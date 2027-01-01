import { Params } from "../db/dialect.ts";
import { type Row, sqlTag, type Tx } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Sent } from "../store/calls.ts";
import type { Store } from "../store/index.ts";
import { human } from "./access.ts";
import { nameOldCalls, targetOf } from "./call-target.ts";
import { type App, CREATE, type Resource, type Rule } from "./compile.ts";
import type { Actor, AnyAction, Reply } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { newValues } from "./fill.ts";
import { maskInput, parseInput } from "./input.ts";
import { hasKey, keyOf } from "./keys.ts";
import type { Links } from "./links.ts";
import { replyOf } from "./reply.ts";
import { submitRequest } from "./requests.ts";
import type { Rows } from "./rows.ts";
import { type Done, type Job, run } from "./run.ts";
import { fixedValues } from "./scope.ts";
import type { Plan, ServiceCalls } from "./service-calls.ts";

/** A change to one existing record, or a new record. */
export type Target =
  { key: string; action: AnyAction; record: string; version: string } | { action: null };
export type Change = Target & {
  actor: Actor;
  resource: Resource;
  input: Row;
  reason: string;
  approval?: Job["approval"];
};
export interface Changed {
  /** The record's key. */
  record: string;
  reply?: Reply | undefined;
}
/** A new record follows the resource's rule for creating, which every caller checked exists. */
const ruleOf = (c: Change): Partial<Rule> => c.action ?? c.resource.creation ?? {};

const OUTDATED = "This record changed since the request was made.";
export const OUTSIDE = "This would put the record outside your own access.";

/** Making changes, or saving them for approval. Permissions were checked by the caller. */
export class Changes {
  constructor(
    private app: App,
    private rows: Rows,
    private links: Links,
    private calls: ServiceCalls,
    private store: Store,
  ) {}

  /** Saves a change for someone to decide on, instead of making it. */
  async propose(
    c: Change,
    title: string,
    peer: boolean,
  ): Promise<{ status: "pending"; proposal: string }> {
    const { actor, resource: r, input, reason } = c;
    await this.links.check(actor, r, ruleOf(c), input);
    const event = this.event(c);
    return submitRequest(
      this.store,
      actor,
      {
        resource: r.name,
        record: c.action ? c.record : null,
        version: c.action ? c.version : null,
        title,
        action: event.action,
        input,
        reason,
        peer,
        requester: human(actor),
        agent: actor.kind === "agent" ? { id: actor.id, name: actor.name } : null,
      },
      { ...event, kind: "proposed", input: maskInput(r, ruleOf(c), input) },
    );
  }

  event(c: Change) {
    return {
      actor: auditActor(c.actor),
      resource: c.resource.name,
      ...(c.action ? { record: c.record } : {}),
      action: c.action ? c.key : CREATE,
      reason: c.reason,
    };
  }

  /** Makes a change, here or in another service. */
  async execute(c: Change): Promise<Changed> {
    const { actor, resource: r, approval } = c;
    const input = maskInput(r, ruleOf(c), c.input);
    const job = { actor, event: this.event(c), input, approval };
    if (c.action?.call) {
      await nameOldCalls(this.app, this.rows, this.store);
      return this.calls.start(
        job,
        { slot: c.record, target: await targetOf(this.rows, r, c.record) },
        () => this.prepare(c),
        this.plan(r, c.action, c.input),
      );
    }
    return run(this.store, job, async ({ operation = "" }) => {
      await this.links.check(actor, r, ruleOf(c), c.input);
      return this.rows.guard(() => r.conn.write((tx) => this.apply(tx, c, operation)));
    });
  }

  /** Makes one change inside a transaction of the caller, who logs it and checked its links. */
  apply(tx: Tx, c: Change, operation: string): Promise<Done<Changed>> {
    return c.action ? this.update(tx, c, operation) : this.insert(tx, c);
  }

  /** What is checked and read just before another service is called. */
  private async prepare(c: Extract<Change, { record: string }>): Promise<Sent> {
    const { actor, resource: r, input, reason } = c;
    await this.links.check(actor, r, ruleOf(c), input);
    return this.rows.guard(() =>
      r.conn.read(async (tx) => {
        const { $version, ...record } = await this.rows.find(tx, actor, r, c.record);
        if ($version !== c.version) throw new AppError("conflict", OUTDATED);
        const ctx = { record, input, reason, requester: human(actor), sql: sqlTag(tx) };
        const checked = await c.action.call?.check?.(ctx);
        return { actor, input, reason, record, checked };
      }),
    );
  }

  /** How an action calls its service and saves the result, now or when it is tried again. */
  plan(r: Resource, a: AnyAction, now?: Row): Plan<Changed> {
    const inputOf = (sent: Sent) => now ?? parseInput(a, sent.input);
    return {
      seconds: a.call?.seconds,
      retryHours: a.call?.retryHours,
      send: async (sent, key, signal) =>
        a.call?.send({
          ...{ record: sent.record ?? {}, input: inputOf(sent), reason: sent.reason },
          ...{ requester: human(sent.actor), checked: sent.checked, key, signal },
        }),
      save: async (sent, result, { record = "", operation = "" }) => {
        if (!a.run) return { result: { record }, outcome: { record } };
        return this.rows.guard(() =>
          r.conn.write(async (tx) => {
            const { actor, reason } = sent;
            // Not limited to what the person may see: it was done, so it has to be saved.
            const now = await this.reread(tx, r, record, true);
            const about = { actor, input: inputOf(sent), reason, key: operation, result };
            return this.act(tx, r, a, now, about);
          }),
        );
      },
    };
  }

  private async reread(tx: Tx, r: Resource, id: string, lock = false): Promise<Row> {
    const params = new Params(r.dialect);
    const where = hasKey(r, id, params);
    if (lock) await r.dialect.lock(tx, r.tableSql, where, params);
    const [row] = await this.rows.select(tx, r, where, params);
    if (!row && lock) throw notFound();
    return row ?? {};
  }

  private async insert(tx: Tx, { actor, resource: r, input }: Change): Promise<Done<Changed>> {
    const limits = this.rows.limits(human(actor), r);
    if (!limits.length) throw new AppError("forbidden", OUTSIDE);
    const values = { ...fixedValues(limits), ...input };
    const record = await this.rows.insert(tx, r, newValues(r, values));
    const changes = this.rows.diff(r, {}, await this.inScope(tx, actor, r, record));
    return { result: { record }, outcome: { record, changes } };
  }

  private async update(tx: Tx, c: Extract<Change, { record: string }>, key: string) {
    const { actor, resource: r, action, record: id, input, reason } = c;
    const before = await this.rows.find(tx, actor, r, id, true);
    if (before.$version !== c.version) throw new AppError("conflict", OUTDATED);
    return this.act(tx, r, action, before, { actor, input, reason, key, result: undefined });
  }

  /** Runs an action's own code on a locked record. */
  private async act(
    tx: Tx,
    r: Resource,
    a: AnyAction,
    before: Row,
    ctx: { actor: Actor; input: Row; reason: string; key: string; result: unknown },
  ): Promise<Done<Changed>> {
    const { $version, ...record } = before;
    const { actor, ...given } = ctx;
    const id = keyOf(r, before);
    let touched = !r.touch;
    const added: { to: Resource; id: string }[] = [];
    const returned = await a.run?.({
      ...given,
      record,
      requester: human(actor),
      sql: sqlTag(tx),
      update: async (values) => {
        touched ||= Object.keys(values).length > 0;
        await this.rows.update(tx, r, id, values);
      },
      insert: async (name, values) => {
        const to = this.app.resources.get(name);
        if (!to || to.conn !== r.conn) {
          throw new Error(`"${a.label}" can't add to "${name}", which isn't in the same database`);
        }
        const made = await this.rows.insert(tx, to, newValues(to, values));
        added.push({ to, id: made });
        return made;
      },
    });
    // Plain edits stay in scope. Other actions may move a record out of it, such as a hand-over.
    if (a === r.allActions.edit) await this.inScope(tx, actor, r, id);
    let after = await this.reread(tx, r, id);
    // The action changed the record with SQL of its own.
    if (!touched && after.$version && after.$version !== $version) {
      await this.rows.touch(tx, r, id);
      after = await this.reread(tx, r, id);
    }
    const changes = this.rows.diff(r, before, after);
    const reply = replyOf(returned);
    const elsewhere: Done<Changed>["added"] = [];
    for (const { to, id } of added) {
      const about = { resource: to.name, record: id, detail: `Added by “${a.label}”` };
      const made = await this.reread(tx, to, id);
      elsewhere.push({ ...about, changes: this.rows.diff(to, {}, made) });
    }
    return {
      ...{ result: { record: id, reply }, outcome: { record: id, changes }, reply },
      added: elsewhere,
    };
  }

  /** Reads a record just written. Throws, which undoes the change, if the actor can't see it. */
  private async inScope(tx: Tx, actor: Actor, r: Resource, id: string): Promise<Row> {
    const [row] = await this.rows.findMany(tx, actor, r, [id]);
    if (!row) throw new AppError("forbidden", OUTSIDE);
    return row;
  }
}
