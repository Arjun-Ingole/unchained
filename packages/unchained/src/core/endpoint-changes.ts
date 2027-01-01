import { Params } from "../db/dialect.ts";
import { type Db, type Row, sqlTag, type Tx } from "../db/types.ts";
import { type AuditEvent, auditActor } from "../store/audit.ts";
import type { Sent } from "../store/calls.ts";
import type { Store } from "../store/index.ts";
import { human } from "./access.ts";
import type { App, Resource } from "./compile.ts";
import type { Actor, Database } from "./define.ts";
import { AppError } from "./errors.ts";
import type { AnyEndpoint, ChangeEndpoint } from "./extend.ts";
import { parseInput } from "./input.ts";
import { hasKey, keyOf } from "./keys.ts";
import { MASK, type Rows } from "./rows.ts";
import { type Done, type Event, type Job, run } from "./run.ts";
import type { Plan, ServiceCalls } from "./service-calls.ts";

/** Stands where a resource's name would be. Resource names can't contain a "$". */
export const ENDPOINT = "$endpoint";

export interface EndpointCall {
  actor: Actor;
  name: string;
  input: Row;
  reason: string;
  /** What the change was based on when it was requested. Checked again before it runs. */
  basis?: string | null;
  approval?: Job["approval"];
}
interface Touched {
  r: Resource;
  id: string;
  before: Row;
}

/** Runs the endpoints that change something. Permissions were checked by the caller. */
export class EndpointChanges {
  constructor(
    private app: App,
    private rows: Rows,
    private calls: ServiceCalls,
    private store: Store,
  ) {}

  /** Signed, because it is shown with the request and could otherwise confirm guesses. */
  async basis(tx: Tx, e: ChangeEndpoint, input: Row): Promise<string | null> {
    if (!e.change.basis) return null;
    const data = await e.change.basis({ input, sql: sqlTag(tx) });
    return this.rows.sign(JSON.stringify(data) ?? "");
  }

  mask(e: AnyEndpoint, input: Row): Row {
    return Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, e.masked?.includes(k) ? MASK : v]),
    );
  }

  database(e: AnyEndpoint): { primary: Db; replica: Db } {
    const db = this.app.databases[e.db ?? "main"] as Database;
    return "primary" in db ? db : { primary: db, replica: db };
  }

  /** Makes a change and returns what its code returned. */
  execute(e: ChangeEndpoint, c: EndpointCall): Promise<unknown> {
    const event = {
      actor: auditActor(c.actor),
      resource: ENDPOINT,
      record: c.name,
      action: "run",
      reason: c.reason,
    };
    const job = { actor: c.actor, event, input: this.mask(e, c.input), approval: c.approval };
    if (e.call) {
      // There is no record to hold on to, so the same input is what can't be sent twice.
      const slot = `${c.name}/${this.rows.sign(`call\n${c.name}\n${JSON.stringify(c.input)}`)}`;
      return this.calls.start(
        job,
        { slot, target: null },
        () => this.prepare(e, c),
        this.plan(c.name, e, c.input),
      );
    }
    return run(this.store, job, (base) =>
      this.write(e, async (tx) => {
        await this.checkBasis(tx, e, c);
        return this.change(tx, e, c, base, undefined);
      }),
    );
  }

  private write = <T>(e: ChangeEndpoint, fn: (tx: Tx) => Promise<T>) =>
    this.rows.guard(() => this.database(e).primary.write(fn));

  private async checkBasis(tx: Tx, e: ChangeEndpoint, c: EndpointCall): Promise<void> {
    if (c.basis !== undefined && c.basis !== (await this.basis(tx, e, c.input))) {
      throw new AppError("conflict", "The data this was based on changed since the request.");
    }
  }

  private prepare(e: ChangeEndpoint, c: EndpointCall): Promise<Sent> {
    const { actor, input, reason } = c;
    return this.rows.guard(() =>
      this.database(e).primary.read(async (tx) => {
        await this.checkBasis(tx, e, c);
        const ctx = { input, ...caller(actor), reason, sql: sqlTag(tx) };
        return { actor, input, reason, checked: await e.call?.check?.(ctx) };
      }),
    );
  }

  /** How an endpoint calls its service and saves the result, now or when it is tried again. */
  plan(name: string, e: ChangeEndpoint, now?: Row): Plan<unknown> {
    const inputOf = (sent: Sent) => now ?? parseInput(e, sent.input);
    return {
      seconds: e.call?.seconds,
      retryHours: e.call?.retryHours,
      send: async (sent, key, signal) => {
        const { actor, reason, checked } = sent;
        const ctx = { input: inputOf(sent), ...caller(actor), reason, checked, key, signal };
        return e.call?.send(ctx);
      },
      save: async (sent, answer, base) => {
        // The answer isn't sent to the page by itself: it can hold more than people may see.
        if (!e.run) return { result: null };
        const c = { ...sent, name, input: inputOf(sent) };
        return this.write(e, (tx) => this.change(tx, e, c, base, answer));
      },
    };
  }

  private async change(
    tx: Tx,
    e: ChangeEndpoint,
    c: EndpointCall,
    base: Event,
    answer: unknown,
  ): Promise<Done<unknown>> {
    const touched = new Map<string, Touched>();
    const result = await e.run?.({
      input: c.input,
      ...caller(c.actor),
      reason: c.reason,
      result: answer,
      key: base.operation ?? "",
      sql: sqlTag(tx),
      update: async (name, id, values) => {
        const r = this.app.resources.get(name);
        if (!r || !e.uses.includes(name) || r.conn !== this.database(e).primary) {
          throw new Error(`Endpoint "${c.name}" can't update "${name}"`);
        }
        const before = await this.rows.find(tx, c.actor, r, id, true);
        const key = `${name}/${keyOf(r, before)}`;
        if (!touched.has(key)) touched.set(key, { r, id, before });
        await this.rows.update(tx, r, id, values);
      },
    });
    const records: AuditEvent[] = [];
    for (const { r, id, before } of touched.values()) {
      const params = new Params(r.dialect);
      const [after] = await this.rows.select(tx, r, hasKey(r, id, params), params);
      records.push({
        ...base,
        kind: "succeeded",
        resource: r.name,
        record: keyOf(r, before),
        action: c.name,
        changes: this.rows.diff(r, before, after ?? {}),
      });
    }
    return { result: result ?? null, also: records };
  }
}

/** Who is responsible, and the agent that asked, if one did. */
export const caller = (a: Actor) => ({
  user: human(a),
  agent: a.kind === "agent" ? { id: a.id, name: a.name } : null,
});
