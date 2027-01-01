import type { z } from "zod";
import { Params } from "../db/dialect.ts";
import { type Db, type Row, sqlTag, type Tx } from "../db/types.ts";
import { type AuditEvent, auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import { hasRole, human } from "./access.ts";
import type { App, Resource } from "./compile.ts";
import type { Actor, Database } from "./define.ts";
import { checkOutput, forAgent } from "./endpoint-output.ts";
import { AppError, notFound } from "./errors.ts";
import type { AnyEndpoint, ChangeEndpoint, QueryEndpoint } from "./extend.ts";
import { parseInput, parseReason } from "./input.ts";
import { submitRequest } from "./requests.ts";
import { MASK, type Rows } from "./rows.ts";
import { type Job, run } from "./run.ts";

/** Stands where a resource's name would be. Resource names can't contain a "$". */
export const ENDPOINT = "$endpoint";

export type CallResult =
  { status: "done"; result: unknown } | { status: "pending"; proposal: string };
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

/** Runs the server functions of custom pages, with the same checks as any other change. */
export class Endpoints {
  private defs: Map<string, AnyEndpoint>;

  constructor(
    private app: App,
    private access: Access,
    private rows: Rows,
    private store: Store,
  ) {
    this.defs = new Map(Object.entries(app.endpoints ?? {}));
    for (const [name, e] of this.defs) this.check(name, e);
  }

  private check(name: string, e: AnyEndpoint) {
    const fail = (message: string): never => {
      throw new Error(`Endpoint "${name}": ${message}`);
    };
    if (!/^[a-z][a-z0-9_]*$/.test(name)) fail("names must be lower_snake_case");
    if (!e.access.length) fail("has no roles in access");
    if (!e.uses.length) fail("list the resources it works with in uses");
    for (const r of e.uses) if (!this.app.resources.has(r)) fail(`unknown resource "${r}"`);
    if (!this.app.databases[e.db ?? "main"]) fail(`unknown database "${e.db}"`);
    for (const key of e.masked ?? []) {
      if (!(key in (e.input?.shape ?? {}))) fail(`masked field "${key}" isn't in input`);
    }
    if (!e.change) {
      if (e.agents !== "read") return;
      if (!e.output) return fail("agents can read it, so list what they get in output");
      try {
        checkOutput(
          e.output,
          e.uses.flatMap((r) => this.app.resources.get(r) ?? []),
        );
      } catch (problem) {
        fail((problem as Error).message);
      }
      return;
    }
    if (e.change.approval && !e.change.approval.by.length) fail("has no approver roles");
    if ((e.change.approval || e.agents === "propose") && !e.change.basis) {
      fail("requests can wait for approval, so set change.basis to stop outdated ones");
    }
  }

  find(name: string): AnyEndpoint | undefined {
    return this.defs.get(name);
  }

  /** Whether the actor can read every resource this works with. */
  canReadAll(actor: Actor, e: AnyEndpoint): boolean {
    return e.uses.every((name) => {
      const r = this.app.resources.get(name);
      return r && this.access.canRead(actor, r);
    });
  }

  /** People run an endpoint or ask for approval. Agents read, or propose a change. */
  canCall(actor: Actor, e: AnyEndpoint): boolean {
    const allowed = hasRole(human(actor), e.access) && this.canReadAll(actor, e);
    if (!allowed || actor.kind === "human") return allowed;
    return e.change ? actor.canPropose && e.agents === "propose" : e.agents === "read";
  }

  callable(actor: Actor): [string, AnyEndpoint][] {
    return [...this.defs].filter(([, e]) => this.canCall(actor, e));
  }

  /** What a page needs to know to offer these to someone. */
  list(actor: Actor) {
    return this.callable(actor).map(([name, e]) => ({
      name,
      label: e.label,
      description: e.description,
      change: e.change
        ? {
            danger: !!e.change.danger,
            mfa: !!e.change.mfa,
            approval: e.change.approval
              ? e.change.approval.when
                ? ("sometimes" as const)
                : ("always" as const)
              : ("never" as const),
          }
        : null,
    }));
  }

  async call(
    actor: Actor,
    name: string,
    body: { input?: unknown; reason?: unknown },
  ): Promise<CallResult> {
    const e = this.defs.get(name);
    if (!e) throw notFound();
    const base = { actor: auditActor(actor), resource: ENDPOINT, record: name, action: "run" };
    if (!this.canCall(actor, e)) {
      await this.store.audit.write({ ...base, kind: "denied" });
      // Same answer as for one that doesn't exist, so names can't be probed.
      throw notFound();
    }
    if (actor.kind === "human") this.access.requireMfa(actor, { label: e.label, ...e.change });
    const input = parseInput(e, body.input);
    if (actor.kind === "agent" && e.masked?.some((key) => input[key] !== undefined)) {
      await this.store.audit.write({ ...base, kind: "denied", detail: "Sensitive field" });
      throw new AppError("forbidden", "Agents can't fill in sensitive fields.");
    }
    if (!e.change) {
      this.access.used(actor, e.access);
      return { status: "done", result: await this.query(actor, name, e, input) };
    }

    const reason = parseReason(body.reason);
    this.access.used(actor, e.access);
    const peer = this.needsPeer(e, input);
    if (actor.kind === "human" && !peer) {
      return { status: "done", result: await this.execute({ actor, name, input, reason }) };
    }
    return submitRequest(
      this.store,
      actor,
      {
        resource: ENDPOINT,
        record: name,
        // From the primary: a replica that lags behind would make the request look outdated.
        version: await this.rows.guard(() =>
          this.database(e).primary.read((tx) => this.basis(tx, e, input)),
        ),
        title: e.label,
        peer,
        action: "run",
        input,
        reason,
        requester: human(actor),
        agent: actor.kind === "agent" ? { id: actor.id, name: actor.name } : null,
      },
      { ...base, kind: "proposed", reason, input: this.mask(e, input) },
    );
  }

  /** Signed, because it is shown with the request and could otherwise confirm guesses. */
  private async basis(tx: Tx, e: AnyEndpoint, input: Row): Promise<string | null> {
    if (!e.change?.basis) return null;
    const data = await e.change.basis({ input, sql: sqlTag(tx) });
    return this.rows.sign(JSON.stringify(data) ?? "");
  }

  needsPeer(e: AnyEndpoint, input: Row): boolean {
    const approval = e.change?.approval;
    return !!approval && (approval.when?.({ input }) ?? true);
  }

  mask(e: AnyEndpoint, input: Row): Row {
    return Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, e.masked?.includes(k) ? MASK : v]),
    );
  }

  private database(e: AnyEndpoint): { primary: Db; replica: Db } {
    const db = this.app.databases[e.db ?? "main"] as Database;
    return "primary" in db ? db : { primary: db, replica: db };
  }

  private async query(actor: Actor, name: string, e: AnyEndpoint, input: Row): Promise<unknown> {
    const run = e.run as (ctx: object) => Promise<unknown>;
    const result = await this.rows.guard(() =>
      this.database(e).replica.read((tx) => run({ input, ...caller(actor), sql: sqlTag(tx) })),
    );
    if (actor.kind === "agent") {
      await this.store.audit.write({
        kind: "read",
        actor: auditActor(actor),
        resource: ENDPOINT,
        record: name,
        input: this.mask(e, input),
      });
    }
    if (actor.kind === "human") return result ?? null;
    return forAgent(name, (e as QueryEndpoint).output as z.ZodType, result ?? null);
  }

  /** Makes a change and returns what its code returned. */
  execute(c: EndpointCall): Promise<unknown> {
    const e = this.defs.get(c.name) as ChangeEndpoint;
    const event = {
      actor: auditActor(c.actor),
      resource: ENDPOINT,
      record: c.name,
      action: "run",
      reason: c.reason,
    };
    const job = { actor: c.actor, event, input: this.mask(e, c.input), approval: c.approval };
    return run(this.store, job, async (base) => {
      const { result, records } = await this.rows.guard(() =>
        this.database(e).primary.write((tx) => this.change(tx, e, c, base)),
      );
      return { result, also: records };
    });
  }

  private async change(
    tx: Tx,
    e: ChangeEndpoint,
    c: EndpointCall,
    base: Omit<AuditEvent, "kind">,
  ): Promise<{ result: unknown; records: AuditEvent[] }> {
    if (c.basis !== undefined && c.basis !== (await this.basis(tx, e, c.input))) {
      throw new AppError("conflict", "The data this was based on changed since the request.");
    }
    const touched = new Map<string, Touched>();
    const result = await e.run({
      input: c.input,
      ...caller(c.actor),
      reason: c.reason,
      sql: sqlTag(tx),
      update: async (name, id, values) => {
        const r = this.app.resources.get(name);
        if (!r || !e.uses.includes(name) || r.conn !== this.database(e).primary) {
          throw new Error(`Endpoint "${c.name}" can't update "${name}"`);
        }
        const before = await this.rows.find(tx, c.actor, r, id, true);
        const key = `${name}/${before[r.pk.name]}`;
        if (!touched.has(key)) touched.set(key, { r, id, before });
        await this.rows.update(tx, r, id, values);
      },
    });
    const records: AuditEvent[] = [];
    for (const { r, id, before } of touched.values()) {
      const params = new Params(r.dialect);
      const [after] = await this.rows.select(
        tx,
        r,
        this.rows.equals(r, r.pk.name, id, params),
        params,
      );
      records.push({
        ...base,
        kind: "succeeded",
        resource: r.name,
        record: String(before[r.pk.name]),
        action: c.name,
        changes: this.rows.diff(r, before, after ?? {}),
      });
    }
    return { result: result ?? null, records };
  }
}

/** Who is responsible, and the agent that asked, if one did. */
const caller = (a: Actor) => ({
  user: human(a),
  agent: a.kind === "agent" ? { id: a.id, name: a.name } : null,
});
