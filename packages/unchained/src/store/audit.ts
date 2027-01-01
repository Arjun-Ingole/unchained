import { createHmac } from "node:crypto";
import type { Actor } from "../core/define.ts";
import { DatabaseError } from "../db/errors.ts";
import type { Db, Tx } from "../db/types.ts";
import { key, storable } from "./audit-schema.ts";

export { auditSchema } from "./audit-schema.ts";

export interface AuditEvent {
  kind:
    | "read"
    | "started"
    | "succeeded"
    | "failed"
    /** Another service may or may not have done it. A later entry of the operation can settle it. */
    | "unknown"
    | "proposed"
    | "rejected"
    | "denied"
    | "login"
    | "exported"
    | "login_refused"
    | "sessions_ended"
    | "mfa_enabled"
    | "mfa_disabled"
    | "mfa_reset"
    | "mfa_failed"
    | "mfa_recovery_used"
    | "person_added"
    | "person_renamed"
    | "person_deactivated"
    | "person_reactivated"
    | "roles_changed"
    | "access_requested"
    | "access_cancelled"
    | "access_approved"
    | "access_rejected"
    | "access_ended"
    | "agent_created"
    | "agent_revoked";
  /** The kind is app for a change made by the app's own code, not by anyone using it. */
  actor: {
    kind: "human" | "agent" | "app";
    id: string;
    name: string;
    owner?: string;
    ownerId?: string;
  };
  /** The person this entry is about, when that isn't the actor, such as whose access changed. */
  subject?: { id: string; name: string };
  resource?: string;
  record?: string;
  action?: string;
  reason?: string;
  input?: unknown;
  changes?: Record<string, { from: unknown; to: unknown }>;
  /** Records of other resources that the change added. */
  added?: { resource: string; record: string }[];
  proposal?: string;
  approvedBy?: string;
  /** Left out of entries from before approvers were recorded by id. */
  approvedById?: string;
  /** Ties an outcome to its "started" entry. */
  operation?: string;
  detail?: string;
}
export type AuditEntry = AuditEvent & { seq: number; at: string };
export type AuditKind = AuditEvent["kind"];

export const auditActor = (a: Actor): AuditEvent["actor"] =>
  a.kind === "human"
    ? { kind: "human", id: a.id, name: a.name }
    : { kind: "agent", id: a.id, name: a.name, owner: a.owner.name, ownerId: a.owner.id };

export interface AuditFilter {
  /** Someone's own entries, their agents', those about them, and changes they approved. */
  person?: string;
  resource?: string;
  record?: string;
  kinds?: string[];
  /** Inclusive start and exclusive end, as ISO timestamps. */
  from?: string;
  to?: string;
}
/** Proof of how long the log was at some moment. Keep copies outside the system database. */
export interface Checkpoint {
  seq: number;
  hash: string;
  at: string;
  signature: string;
}
export interface Verification {
  ok: boolean;
  entries: number;
  brokenAt?: number;
  /** The log ends before a checkpoint that was taken earlier. */
  truncated?: boolean;
  /** The checkpoint the log was compared with, if there was one. */
  checkpoint?: { seq: number; at: string };
}

const GENESIS = "genesis";
const BATCH = 200;

interface Stored {
  seq: string;
  prev: string;
  hash: string;
  body: string;
}
interface Waiting {
  events: AuditEvent[];
  resolve: () => void;
  reject: (e: unknown) => void;
}

/** An append-only log where each entry is signed together with the one before it. */
export class AuditLog {
  private db: Db;
  private queue: Waiting[] = [];
  private draining = false;
  private listeners = new Set<(entries: AuditEntry[]) => void>();
  private uncommitted = new WeakMap<Tx, AuditEntry[]>();

  constructor(
    db: Db,
    private secret: string,
  ) {
    this.db = this.observe(db);
  }

  private sign = (text: string) => createHmac("sha256", this.secret).update(text).digest("hex");
  private hash = (seq: number, prev: string, body: string) => this.sign(`${seq}\n${prev}\n${body}`);

  /** Hears about entries after they are committed. A listener can't delay or fail a change. */
  on(listener: (entries: AuditEntry[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Wraps a connection so that entries appended in its transactions reach the listeners. */
  observe(db: Db): Db {
    return {
      ...db,
      write: async (fn) => {
        let used: Tx | undefined;
        const result = await db.write((tx) => {
          used = tx;
          return fn(tx);
        });
        const entries = used && this.uncommitted.get(used);
        if (entries) this.announce(entries);
        return result;
      },
    };
  }

  private announce(entries: AuditEntry[]) {
    for (const listener of this.listeners) {
      try {
        listener(entries);
      } catch (e) {
        console.error("[unchained] audit listener failed:", e);
      }
    }
  }

  /** Adds entries as part of a transaction, so they are saved together with what they describe. */
  async append(tx: Tx, ...events: AuditEvent[]) {
    await tx.query("SELECT pg_advisory_xact_lock(7283910)");
    const [last] = await tx.query<{ seq: string; hash: string }>(
      "SELECT seq::text, hash FROM unchained.audit ORDER BY audit.seq DESC LIMIT 1",
    );
    let seq = Number(last?.seq ?? 0);
    let prev = last?.hash ?? GENESIS;
    const params: unknown[] = [];
    const added: AuditEntry[] = [];
    const rows = events.map((event) => {
      const at = new Date().toISOString();
      const body = storable(JSON.stringify({ at, ...event }));
      seq += 1;
      const hash = this.hash(seq, prev, body);
      const n = params.push(String(seq), prev, hash, body);
      prev = hash;
      added.push({ ...event, at, seq });
      return `($${n - 3}::text::bigint, $${n - 2}, $${n - 1}, $${n})`;
    });
    await tx.query(
      `INSERT INTO unchained.audit (seq, prev, hash, body) VALUES ${rows.join(", ")}`,
      params,
    );
    this.uncommitted.set(tx, [...(this.uncommitted.get(tx) ?? []), ...added]);
  }

  /**
   * Adds entries, all or none, and resolves once they are committed. The log is a chain, so only
   * one write can happen at a time. Entries that arrive meanwhile share the next transaction.
   */
  write(...events: AuditEvent[]): Promise<void> {
    return new Promise((resolve, reject) => {
      this.queue.push({ events, resolve, reject });
      if (!this.draining) void this.drain();
    });
  }

  private async drain() {
    this.draining = true;
    while (this.queue.length) {
      await this.save(this.queue.splice(0, BATCH));
    }
    this.draining = false;
  }

  /**
   * Saves entries together. If the database refuses one, halves the batch until only that one is
   * left, so nobody's entry is lost because of someone else's.
   */
  private async save(batch: Waiting[], retry = true): Promise<void> {
    try {
      await this.db.write((tx) => this.append(tx, ...batch.flatMap((w) => w.events)));
      for (const w of batch) w.resolve();
    } catch (e) {
      if (!isRefusal(e)) {
        // The database itself has a problem. Taking the batch apart would only add to it.
        if (retry) return this.save(batch, false);
        for (const w of batch) w.reject(e);
      } else if (batch.length === 1) {
        batch[0]?.reject(e);
      } else {
        const half = Math.ceil(batch.length / 2);
        await this.save(batch.slice(0, half));
        await this.save(batch.slice(half));
      }
    }
  }

  /** Newest first, or oldest first when following the log from `after`. */
  async list(
    q: AuditFilter & { before?: number; after?: number; limit: number },
  ): Promise<AuditEntry[]> {
    const params: unknown[] = [];
    const where = ["true"];
    const add = (clause: (n: string) => string, value: unknown) => {
      if (value !== undefined) where.push(clause(`$${params.push(String(value))}::text`));
    };
    const people = ["person_key", "subject_key", "approver_key"];
    add((n) => `(${people.map((who) => `${who} = ${key(n)}`).join(" OR ")})`, q.person);
    add((n) => `resource = ${n}`, q.resource);
    add((n) => `record_key = ${key(n)}`, q.record);
    add((n) => `at >= ${n}`, q.from);
    add((n) => `at < ${n}`, q.to);
    add((n) => `audit.seq < ${n}::bigint`, q.before);
    add((n) => `audit.seq > ${n}::bigint`, q.after);
    if (q.kinds?.length) {
      add((n) => `kind IN (SELECT json_array_elements_text(${n}::json))`, JSON.stringify(q.kinds));
    }
    const rows = await this.db.read((tx) =>
      tx.query<{ seq: string; body: string }>(
        `SELECT seq::text, body FROM unchained.audit WHERE ${where.join(" AND ")}
         ORDER BY audit.seq ${q.after === undefined ? "DESC" : "ASC"}
         LIMIT ${Math.min(1000, Math.max(1, Math.trunc(q.limit)))}`,
        params,
      ),
    );
    return rows.map((r) => ({ ...(JSON.parse(r.body) as AuditEntry), seq: Number(r.seq) }));
  }

  private seal = (c: Omit<Checkpoint, "signature">) =>
    this.sign(`checkpoint\n${c.seq}\n${c.hash}\n${c.at}`);

  /** Signs the current end of the log. Returns null while the log is empty. */
  async checkpoint(): Promise<Checkpoint | null> {
    const [last] = await this.db.read((tx) =>
      tx.query<{ seq: string; hash: string }>(
        "SELECT seq::text, hash FROM unchained.audit ORDER BY audit.seq DESC LIMIT 1",
      ),
    );
    if (!last) return null;
    const c = { seq: Number(last.seq), hash: last.hash, at: new Date().toISOString() };
    return { ...c, signature: this.seal(c) };
  }

  /** Whether we signed this checkpoint, so a forged one can't raise a false alarm. */
  isOurs = (c: Checkpoint): boolean => c.signature === this.seal(c);

  /** Whether the log still contains the entry a checkpoint was taken at. */
  async holds(c: Checkpoint): Promise<boolean> {
    const rows = await this.db.read((tx) =>
      tx.query("SELECT 1 FROM unchained.audit WHERE audit.seq = $1::text::bigint AND hash = $2", [
        String(c.seq),
        c.hash,
      ]),
    );
    return rows.length > 0;
  }

  /**
   * Recomputes the chain. On its own this finds edited, reordered or missing entries. Finding a
   * cut-off end takes a checkpoint that was kept somewhere else.
   */
  async verify(known?: Checkpoint | null): Promise<Verification> {
    const against = known ? { checkpoint: { seq: known.seq, at: known.at } } : {};
    let prev = GENESIS;
    let seq = 0;
    for (;;) {
      const rows = await this.db.read((tx) =>
        tx.query<Stored>(
          `SELECT seq::text, prev, hash, body FROM unchained.audit
           WHERE audit.seq > $1::text::bigint ORDER BY audit.seq LIMIT 1000`,
          [String(seq)],
        ),
      );
      if (!rows.length) break;
      for (const r of rows) {
        const n = Number(r.seq);
        const intact = n === seq + 1 && r.prev === prev && r.hash === this.hash(n, prev, r.body);
        if (!intact || (n === known?.seq && r.hash !== known.hash)) {
          return { ok: false, entries: seq, brokenAt: n, ...against };
        }
        seq = n;
        prev = r.hash;
      }
    }
    if (known && known.seq > seq) {
      return { ok: false, entries: seq, brokenAt: seq + 1, truncated: true, ...against };
    }
    return { ok: true, entries: seq, ...against };
  }
}

/** True if the database refused what we sent, rather than being unreachable, overloaded or slow. */
const isRefusal = (e: unknown) =>
  e instanceof DatabaseError && e.problem !== "timeout" && e.problem !== "unavailable";
