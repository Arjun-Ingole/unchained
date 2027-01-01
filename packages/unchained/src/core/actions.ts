import type { Row } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import { human } from "./access.ts";
import { type Changes, OUTSIDE } from "./changes.ts";
import { CREATE, type Resource, type Rule } from "./compile.ts";
import type { Actor, AnyAction, Reply } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { isHidden, needsPeer, parseInput, parseReason } from "./input.ts";
import { keyOf } from "./keys.ts";
import { type Rows, recordKey } from "./rows.ts";
import { fixedValues } from "./scope.ts";
import { newTitleOf, titleOf } from "./titles.ts";

/** `record` is the key of the new record after creating one. */
export type ActResult =
  ({ status: "done"; record?: string } & Reply) | { status: "pending"; proposal: string };
export type BulkItem =
  | { id: string; status: "done" }
  | { id: string; status: "pending"; proposal: string }
  | { id: string; status: "failed"; code: string; message: string }
  /** Another service may or may not have done it. */
  | { id: string; status: "unknown"; message: string };
export interface BulkResult {
  results: BulkItem[];
  done: number;
  pending: number;
  failed: number;
  unknown: number;
}

type Checked = { input: Row; reason: string };

export const MAX_BULK = 100;
/** Calls take as long as the other service does. No more are started after this long. */
const BULK_SECONDS = 45;
const STOPPED = {
  slow: "Not started, because the others took too long. Run it again for the rest.",
  unknown: "Not started, because nobody knows how the one before ended.",
};

/** Starting changes: who may do what, and whether it runs now or waits for someone. */
export class Actions {
  constructor(
    private access: Access,
    private rows: Rows,
    private changes: Changes,
    private store: Store,
  ) {}

  async run(
    actor: Actor,
    name: string,
    id: string,
    key: string,
    body: { input?: unknown; reason?: unknown; version?: unknown },
  ): Promise<ActResult> {
    const { r, a } = this.find(actor, name, key);
    const checked = await this.authorize(actor, r, key, a, body, { record: recordKey(id) });
    return this.runOne(actor, r, key, a, id, body.version, checked);
  }

  /**
   * Runs one action on many records. Anything wrong with the request as a whole stops it before
   * the first change. After that each record succeeds, waits or fails on its own.
   */
  async bulk(
    actor: Actor,
    name: string,
    key: string,
    body: { records: { id: string; version: string }[]; input?: unknown; reason?: unknown },
  ): Promise<BulkResult> {
    const { r, a } = this.find(actor, name, key);
    const { records } = body;
    const detail = `${records.length} records at once`;
    const checked = await this.authorize(actor, r, key, a, body, { detail });
    if (!a.bulk) throw new AppError("invalid", `"${a.label}" works on one record at a time.`);
    if (!records.length || records.length > MAX_BULK) {
      throw new AppError("invalid", `Select 1 to ${MAX_BULK} records.`);
    }
    if (new Set(records.map((x) => x.id)).size < records.length) {
      throw new AppError("invalid", "The same record was selected twice.");
    }
    const results: BulkItem[] = [];
    const until = Date.now() + BULK_SECONDS * 1000;
    // One at a time: changes that touch the same rows would otherwise block each other.
    for (const { id, version } of records) {
      // A service that stops answering would otherwise leave every record with an unknown outcome.
      const stop = results.some((x) => x.status === "unknown")
        ? STOPPED.unknown
        : a.call && Date.now() > until && STOPPED.slow;
      if (stop) {
        results.push({ id, status: "failed", code: "unavailable", message: stop });
        continue;
      }
      try {
        const result = await this.runOne(actor, r, key, a, id, version, checked);
        results.push(
          result.status === "done"
            ? { id, status: "done" }
            : { id, status: "pending", proposal: result.proposal },
        );
      } catch (e) {
        results.push(problemOf(id, e));
      }
    }
    const total = (status: BulkItem["status"]) => results.filter((x) => x.status === status).length;
    return {
      ...{ results, done: total("done"), pending: total("pending") },
      ...{ failed: total("failed"), unknown: total("unknown") },
    };
  }

  async create(
    actor: Actor,
    name: string,
    body: { input?: unknown; reason?: unknown },
  ): Promise<ActResult> {
    const r = this.access.resource(actor, name);
    const a = r.creation;
    if (!a) throw notFound();
    const scope = fixedValues(this.rows.limits(human(actor), r));
    const given = body.input && typeof body.input === "object" ? body.input : {};
    // A scoped person doesn't have to fill in what their scope already decides.
    const preset = Object.entries(scope).filter(([k]) => r.create?.fields.includes(k));
    const input = { ...this.presetInput(r, Object.fromEntries(preset)), ...given };
    const checked = await this.authorize(actor, r, CREATE, a, { ...body, input }, {});
    const change = { actor, resource: r, action: null, ...checked };
    const row = { ...scope, ...checked.input };
    if (this.rows.outside(human(actor), r, row)) {
      await this.store.audit.write({
        ...this.changes.event(change),
        kind: "denied",
        detail: OUTSIDE,
      });
      throw new AppError("forbidden", OUTSIDE);
    }
    const peer = needsPeer(a, row, checked.input);
    if (actor.kind === "agent" || peer) {
      const title = newTitleOf(r, row, {}) ?? `New record in ${r.label}`;
      return this.changes.propose(change, title, peer);
    }
    return { status: "done", record: (await this.changes.execute(change)).record };
  }

  /** Writes scope values the way the form expects them: numbers as text. */
  private presetInput(r: Resource, values: Row): Row {
    return Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, r.all.get(k)?.kind === "boolean" ? v : String(v)]),
    );
  }

  private find(actor: Actor, name: string, key: string): { r: Resource; a: AnyAction } {
    const r = this.access.resource(actor, name);
    const a = Object.hasOwn(r.allActions, key) ? r.allActions[key] : undefined;
    if (!a) throw notFound();
    return { r, a };
  }

  /** The checks that don't depend on a record: role, two-factor sign-in, reason and input. */
  private async authorize(
    actor: Actor,
    r: Resource,
    key: string,
    a: Rule,
    body: { input?: unknown; reason?: unknown },
    about: { record?: string; detail?: string },
  ): Promise<Checked> {
    const base = { ...about, actor: auditActor(actor), resource: r.name, action: key };
    if (!this.access.canAct(actor, r, a)) {
      const record = about.record && (await this.keyOf(actor, r, about.record));
      await this.store.audit.write({ ...base, ...(record ? { record } : {}), kind: "denied" });
      throw new AppError("forbidden", `You don't have permission to run "${a.label}".`);
    }
    // An agent only proposes. The person who approves is the one who needs two-factor sign-in.
    if (actor.kind === "human") this.access.requireMfa(actor, a);
    const reason = parseReason(body.reason);
    const input = parseInput(a, body.input);
    if (actor.kind === "agent" && Object.keys(input).some((k) => isHidden(r, a, k))) {
      await this.store.audit.write({ ...base, kind: "denied", detail: "Sensitive field" });
      throw new AppError("forbidden", "Agents can't change sensitive fields.");
    }
    const [other] = this.access.notTheirs(actor, r, a, input);
    if (other !== undefined) {
      const label = r.all.get(other)?.label ?? other;
      await this.store.audit.write({ ...base, kind: "denied", detail: `Tried to set ${label}` });
      throw new AppError("forbidden", `You don't have permission to change "${label}".`);
    }
    this.access.used(actor, a.access);
    return { input, reason };
  }

  /** The key as the database writes it, or as it was sent if the actor can't see such a record. */
  private async keyOf(actor: Actor, r: Resource, id: string): Promise<string> {
    const find = () => r.conn.read((tx) => this.rows.find(tx, actor, r, id));
    const row = await this.rows.guard(find).catch((e) => {
      if (e instanceof AppError) return null;
      throw e;
    });
    return row ? keyOf(r, row) : id;
  }

  /** Changes one record, or asks for approval. The role and input were already checked. */
  private async runOne(
    actor: Actor,
    r: Resource,
    key: string,
    a: AnyAction,
    id: string,
    version: unknown,
    checked: Checked,
  ): Promise<ActResult> {
    const row = await this.rows.guard(() => r.conn.read((tx) => this.rows.find(tx, actor, r, id)));
    if (row.$version !== version) {
      throw new AppError("conflict", "This record changed since you opened it. Review it again.");
    }
    if (a.available && !a.available(row)) {
      throw new AppError("conflict", `"${a.label}" isn't available for this record right now.`);
    }
    // The key the database uses, so "01" and "1" are the same record in the log.
    const record = keyOf(r, row);
    const at = { key, action: a, record, version: String(row.$version) };
    const change = { actor, resource: r, ...at, ...checked };
    const peer = needsPeer(a, row, checked.input);
    if (actor.kind === "agent" || peer) {
      if (key === "edit" && this.rows.outside(human(actor), r, { ...row, ...checked.input })) {
        throw new AppError("forbidden", OUTSIDE);
      }
      // Without the titles of links, because whoever decides may not be allowed to see those.
      return this.changes.propose(change, titleOf(r, row, {}) ?? record, peer);
    }
    const { reply } = await this.changes.execute(change);
    return { status: "done", ...reply };
  }
}

/** Turns an error into something safe to show. The details go to the server's log only. */
function problemOf(id: string, e: unknown): BulkItem {
  if (e instanceof AppError) {
    const { code, message } = e;
    return code === "unknown"
      ? { id, status: "unknown", message }
      : { id, status: "failed", code, message };
  }
  const reference = crypto.randomUUID().slice(0, 8);
  console.error(`[unchained] error ${reference}:`, e);
  const message = `Something went wrong (reference ${reference}).`;
  return { id, status: "failed", code: "internal", message };
}
