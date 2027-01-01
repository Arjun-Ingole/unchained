import type { Actor } from "../core/define.ts";
import type { Db, Row, Tx } from "../db/types.ts";
import type { AuditEvent } from "./audit.ts";
import { Cipher } from "./crypto.ts";

/** What a call is made with. Kept, so that trying again sends exactly the same. */
export interface Sent {
  actor: Actor;
  input: Row;
  reason: string;
  /** The record as it was before the call. Left out for an endpoint. */
  record?: Row;
  /** What `check` returned. */
  checked: unknown;
}

/** What a call is about. */
export interface NewCall {
  /** The operation in the audit log, and the key that the other service gets. */
  id: string;
  resource: string;
  record: string;
  /** Only one unfinished call may have this name within a resource. */
  slot: string;
  /** Names the row itself. Only one unfinished call may have it, through whichever resource. */
  target: string | null;
  action: string;
  reason: string;
  /** Who started it, or tried it again last. */
  actor: AuditEvent["actor"];
  /** The request this carries out, and who approved it. */
  approval: { id: string; by: { id: string; name: string } } | null;
}

/** A call to another service that hasn't ended in "done" or "failed" yet. */
export interface Call extends NewCall {
  /** "unknown" waits for a person. */
  status: "running" | "unknown";
  /** Why the outcome is unknown. */
  note: string | null;
  /** Counts the tries. An earlier one that answers late may not save anything. */
  attempt: number;
  /** Null until just before the first try, so null means that nothing was sent. */
  sentAt: string | null;
  /** The service did it, so only saving is left. */
  answered: boolean;
  /** Null if nothing was sent, or if it can't be decrypted. */
  sent: Sent | null;
  answer: unknown;
}

export const callsSchema = [
  // Only calls that aren't settled. Everything that happened stays in the audit log.
  `CREATE TABLE IF NOT EXISTS unchained.calls (
     id text PRIMARY KEY, resource text NOT NULL, record text NOT NULL, slot text NOT NULL,
     action text NOT NULL, reason text NOT NULL, actor text NOT NULL, approval text,
     status text NOT NULL DEFAULT 'running', note text, attempt integer NOT NULL DEFAULT 1,
     sent text, answer text, sent_at timestamptz,
     started_at timestamptz NOT NULL DEFAULT now(), UNIQUE (resource, slot))`,
  "ALTER TABLE unchained.calls ADD COLUMN IF NOT EXISTS target text",
  "CREATE UNIQUE INDEX IF NOT EXISTS calls_target ON unchained.calls (target)",
];

/** Longer than a call and saving its result can take. See MAX_SECONDS in core/service-calls.ts. */
const LOST_AFTER = "5 minutes";

/** What the encrypted parts belong to. If any of this is changed in the database, they won't open. */
const boundTo = (
  part: "sent" | "answer",
  c: Pick<NewCall, "id" | "resource" | "slot" | "action">,
) => JSON.stringify([part, c.id, c.resource, c.slot, c.action]);

/** Calls to other services that are running or have an unknown outcome. */
export class Calls {
  private cipher: Cipher;

  constructor(
    private db: Db,
    secret: string,
  ) {
    this.cipher = new Cipher(secret, "calls");
  }

  /** Takes the slot and the target. False if another call has either. */
  async reserve(tx: Tx, c: NewCall): Promise<boolean> {
    const rows = await tx.query(
      `INSERT INTO unchained.calls (id, resource, record, slot, action, reason, actor, approval,
         target)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING RETURNING id`,
      [
        ...[c.id, c.resource, c.record, c.slot, c.action, c.reason],
        ...[JSON.stringify(c.actor), c.approval && JSON.stringify(c.approval), c.target],
      ],
    );
    return rows.length > 0;
  }

  /** Open calls about records from before rows were held by name. */
  async unnamed(): Promise<Pick<NewCall, "id" | "resource" | "record">[]> {
    // An endpoint holds its input instead, so its name is never a record of a resource.
    return this.db.read((tx) =>
      tx.query(
        "SELECT id, resource, record FROM unchained.calls WHERE target IS NULL AND slot = record",
      ),
    );
  }

  /** Gives an old call its row, unless another open call has that row already. */
  async name(id: string, target: string): Promise<void> {
    await this.db.write((tx) =>
      tx.query(
        `UPDATE unchained.calls SET target = $2 WHERE id = $1 AND target IS NULL
           AND NOT EXISTS (SELECT 1 FROM unchained.calls o WHERE o.target = $2)`,
        [id, target],
      ),
    );
  }

  /** Call it just before the first try. False if this call was given up on in the meantime. */
  async sending(c: NewCall, sent: Sent): Promise<boolean> {
    const sealed = this.cipher.seal(JSON.stringify(sent), boundTo("sent", c));
    return this.update("sent = $2, sent_at = now() WHERE id = $1 AND sent IS NULL", [c.id, sealed]);
  }

  /**
   * Whether this try may still send. Also starts the time over after which a server counts as lost,
   * so nobody can settle the call from under it for that long.
   */
  current(id: string, attempt: number): Promise<boolean> {
    return this.update(
      `started_at = now()
       WHERE id = $1 AND status = 'running' AND attempt = $2::text::integer`,
      [id, String(attempt)],
    );
  }

  /** Keeps the answer, so it can still be saved after a crash. False if a later try took over. */
  async answered(c: NewCall, attempt: number, answer: unknown): Promise<boolean> {
    const sealed = this.cipher.seal(JSON.stringify(answer ?? null), boundTo("answer", c));
    return this.update(
      `answer = $2, status = 'running', started_at = now()
       WHERE id = $1 AND attempt = $3::text::integer`,
      [c.id, sealed, String(attempt)],
    );
  }

  private update(change: string, params: unknown[]): Promise<boolean> {
    return this.db.write(async (tx) => {
      const rows = await tx.query(`UPDATE unchained.calls SET ${change} RETURNING id`, params);
      return rows.length > 0;
    });
  }

  /**
   * Starts another try of a call with an unknown outcome and returns its number, or null if
   * someone else was first. The service only recognises the key for `hours`, except when it has
   * answered already.
   */
  async retry(tx: Tx, id: string, actor: Call["actor"], hours: number): Promise<number | null> {
    const [row] = await tx.query<{ attempt: number }>(
      `UPDATE unchained.calls
       SET status = 'running', attempt = attempt + 1, started_at = now(), actor = $2, note = NULL
       WHERE id = $1 AND status = 'unknown' AND (answer IS NOT NULL
         OR sent_at > now() - make_interval(secs => $3::text::double precision * 3600))
       RETURNING attempt`,
      [id, JSON.stringify(actor), String(hours)],
    );
    return row?.attempt ?? null;
  }

  /** Leaves a running call for a person. False if it ended or a later try took over. */
  async giveUp(tx: Tx, id: string, attempt: number, note: string): Promise<boolean> {
    const rows = await tx.query(
      `UPDATE unchained.calls SET status = 'unknown', note = $2
       WHERE id = $1 AND status = 'running' AND attempt = $3::text::integer RETURNING id`,
      [id, note, String(attempt)],
    );
    return rows.length > 0;
  }

  /**
   * Forgets a call, and frees its slot, now that its outcome is known. `only` keeps it if it has
   * moved on: "unknown" if someone tries it again, "unsent" if it was sent after all.
   */
  async settle(tx: Tx, id: string, only?: "unknown" | "unsent"): Promise<boolean> {
    const still = { unknown: "AND status = 'unknown'", unsent: "AND sent IS NULL" };
    const rows = await tx.query(
      `DELETE FROM unchained.calls WHERE id = $1 ${only ? still[only] : ""} RETURNING id`,
      [id],
    );
    return rows.length > 0;
  }

  /** Oldest first. `lost` are those whose server must have stopped halfway. */
  async list(filter: { id?: string; lost?: true } = {}): Promise<Call[]> {
    const where = filter.lost
      ? `status = 'running' AND started_at < now() - interval '${LOST_AFTER}'`
      : "true";
    const rows = await this.db.read((tx) =>
      tx.query<Record<string, string | null> & { attempt: number }>(
        `SELECT id, resource, record, slot, target, action, reason, actor, approval, status, note, attempt,
           sent, answer, to_json(sent_at)#>>'{}' AS sent_at
         FROM unchained.calls WHERE ${where} AND ($1::text IS NULL OR id = $1)
         ORDER BY calls.sent_at, id`,
        [filter.id ?? null],
      ),
    );
    return rows.map((r) => this.read(r));
  }

  private read(r: Record<string, string | null> & { attempt: number }): Call {
    const s = r as unknown as Record<string, string>;
    const about = {
      ...{ id: s.id as string, resource: s.resource as string, slot: s.slot as string },
      action: s.action as string,
    };
    const open = (part: "sent" | "answer") => {
      const text = r[part] ? this.cipher.open(r[part], boundTo(part, about)) : null;
      return text === null ? null : JSON.parse(text);
    };
    return {
      ...about,
      record: s.record as string,
      target: r.target ?? null,
      reason: s.reason as string,
      actor: JSON.parse(s.actor as string),
      approval: r.approval ? JSON.parse(r.approval) : null,
      status: s.status as Call["status"],
      note: r.note ?? null,
      attempt: r.attempt,
      sentAt: r.sent_at ?? null,
      answered: r.answer !== null,
      sent: open("sent"),
      answer: open("answer"),
    };
  }
}
