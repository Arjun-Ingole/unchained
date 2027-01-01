import { Params } from "../db/dialect.ts";
import { type Row, sqlTag, type Tx } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import { human } from "./access.ts";
import { CREATE, type Resource, type Rule } from "./compile.ts";
import type { Actor, AnyAction } from "./define.ts";
import { AppError } from "./errors.ts";
import { filled, newValues } from "./fill.ts";
import { maskInput } from "./input.ts";
import type { Links } from "./links.ts";
import { submitRequest } from "./requests.ts";
import type { Rows } from "./rows.ts";
import { type Job, run } from "./run.ts";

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
/** A new record follows the resource's rule for creating, which every caller checked exists. */
const ruleOf = (c: Change): Partial<Rule> => c.action ?? c.resource.creation ?? {};

export const OUTSIDE = "This would put the record outside your own access.";

/** Making changes, or saving them for approval. Permissions were checked by the caller. */
export class Changes {
  constructor(
    private rows: Rows,
    private links: Links,
    private store: Store,
  ) {}

  /** Saves a change for someone to decide on, instead of making it. */
  async propose(
    c: Change,
    title: string,
    peer: boolean,
  ): Promise<{ status: "pending"; proposal: string }> {
    const { actor, resource: r, input, reason } = c;
    await this.links.check(actor, r, input);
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

  /** Makes a change and returns the record's key. */
  execute(c: Change): Promise<string> {
    const { actor, resource: r, approval } = c;
    const input = maskInput(r, ruleOf(c), c.input);
    return run(this.store, { actor, event: this.event(c), input, approval }, async () => {
      await this.links.check(actor, r, c.input);
      const outcome = await this.rows.guard(() =>
        r.conn.write((tx) => (c.action ? this.update(tx, c) : this.insert(tx, c))),
      );
      return { result: outcome.record, outcome };
    });
  }

  private async insert(tx: Tx, { actor, resource: r, input }: Change) {
    const scope = this.rows.scopeValues(human(actor), r);
    if (!scope) throw new AppError("forbidden", OUTSIDE);
    const record = await this.rows.insert(tx, r, newValues(r, { ...scope, ...input }));
    return { record, changes: this.rows.diff(r, {}, await this.inScope(tx, actor, r, record)) };
  }

  private async update(tx: Tx, c: Extract<Change, { record: string }>) {
    const { actor, resource: r, action, record: id, input, reason } = c;
    const before = await this.rows.find(tx, actor, r, id, true);
    if (before.$version !== c.version) {
      throw new AppError("conflict", "This record changed since the request was made.");
    }
    const { $version, ...record } = before;
    const touch = filled(r.touch, new Date());
    let touched = !r.touch;
    await action.run({
      record,
      input,
      reason,
      requester: human(actor),
      sql: sqlTag(tx),
      update: async (values) => {
        if (!Object.keys(values).length) return;
        touched = true;
        await this.rows.update(tx, r, id, { ...touch, ...values });
      },
    });
    // Plain edits stay in scope. Other actions may move a record out of it, such as a hand-over.
    if (action === r.allActions.edit) await this.inScope(tx, actor, r, id);
    const params = new Params(r.dialect);
    const key = this.rows.equals(r, r.pk.name, id, params);
    const read = () => this.rows.select(tx, r, key, params);
    let [after] = await read();
    // The action changed the record with SQL of its own.
    if (!touched && after && after.$version !== $version) {
      await this.rows.update(tx, r, id, touch);
      [after] = await read();
    }
    return { record: id, changes: this.rows.diff(r, before, after ?? {}) };
  }

  /** Reads a record just written. Throws, which undoes the change, if the actor can't see it. */
  private async inScope(tx: Tx, actor: Actor, r: Resource, id: string): Promise<Row> {
    const [row] = await this.rows.findMany(tx, actor, r, [id]);
    if (!row) throw new AppError("forbidden", OUTSIDE);
    return row;
  }
}
