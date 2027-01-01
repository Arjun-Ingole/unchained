import type { Db } from "../db/types.ts";

export interface NewNotification {
  userId: string;
  type: "request" | "approved" | "rejected" | "failed" | "access" | "agent";
  text: string;
  /** Where it leads, inside the app. */
  link: string;
  resource?: string;
  /** The request it is about. It is only shown to people who may still see that request. */
  request?: string;
}
export interface Notification extends Omit<NewNotification, "userId"> {
  /** The audit entry it came from. */
  id: number;
  at: string;
  read: boolean;
}
export interface Delivery {
  seq: number;
  target: string;
  body: string;
  attempts: number;
}
/** What one audit entry leads to: messages for people, and one for each webhook. */
export interface Outcome {
  seq: number;
  at: string;
  people: NewNotification[];
  webhooks: { target: string; body: string }[];
}

const KEEP_DAYS = 90;
const MAX_RECENT = 200;

export const notificationsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.notifications (
     seq bigint NOT NULL, user_id text NOT NULL REFERENCES unchained.users(id),
     type text NOT NULL, text text NOT NULL, link text NOT NULL, resource text,
     at timestamptz NOT NULL, read_at timestamptz, PRIMARY KEY (user_id, seq))`,
  "ALTER TABLE unchained.notifications ADD COLUMN IF NOT EXISTS request text",
  `UPDATE unchained.notifications SET request = substring(link FROM '^/requests\\?id=(.+)$')
   WHERE request IS NULL AND link LIKE '/requests?id=%'`,
  "CREATE INDEX IF NOT EXISTS notifications_at ON unchained.notifications (at)",
  // Messages to send wait here, so a restart or a receiver that is down doesn't lose them.
  `CREATE TABLE IF NOT EXISTS unchained.webhook_outbox (
     seq bigint NOT NULL, target text NOT NULL, body text NOT NULL,
     attempts integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (seq, target))`,
  // The last audit entry that was handled. Starts at the end, so old entries notify nobody.
  `CREATE TABLE IF NOT EXISTS unchained.notify_cursor (
     one boolean PRIMARY KEY DEFAULT true CHECK (one), seq bigint NOT NULL)`,
  `INSERT INTO unchained.notify_cursor (seq) SELECT COALESCE(max(seq), 0) FROM unchained.audit
   ON CONFLICT DO NOTHING`,
];

/** Each person's notifications, and the webhook messages that still have to be sent. */
export class Notifications {
  constructor(private db: Db) {}

  async cursor(): Promise<number> {
    const [c] = await this.db.read((tx) =>
      tx.query<{ seq: string }>("SELECT seq::text FROM unchained.notify_cursor"),
    );
    return Number(c?.seq ?? 0);
  }

  /** Saves what came out of some audit entries, once, even if several servers handled them. */
  async save(outcomes: Outcome[], upTo: number): Promise<void> {
    await this.db.write(async (tx) => {
      const [c] = await tx.query<{ seq: string }>(
        "SELECT seq::text FROM unchained.notify_cursor FOR UPDATE",
      );
      const done = Number(c?.seq ?? 0);
      if (upTo <= done) return;
      for (const o of outcomes) {
        if (o.seq <= done) continue;
        for (const n of o.people) {
          await tx.query(
            `INSERT INTO unchained.notifications (seq, user_id, type, text, link, resource, request, at)
             VALUES ($1::text::bigint, $2, $3, $4, $5, $6, $7, $8::text::timestamptz)
             ON CONFLICT DO NOTHING`,
            [
              ...[String(o.seq), n.userId, n.type, n.text, n.link],
              ...[n.resource ?? null, n.request ?? null, o.at],
            ],
          );
        }
        for (const w of o.webhooks) {
          await tx.query(
            `INSERT INTO unchained.webhook_outbox (seq, target, body)
             VALUES ($1::text::bigint, $2, $3)`,
            [String(o.seq), w.target, w.body],
          );
        }
      }
      await tx.query("UPDATE unchained.notify_cursor SET seq = $1::text::bigint", [String(upTo)]);
      await tx.query(
        `DELETE FROM unchained.notifications WHERE at < now() - interval '${KEEP_DAYS} days'`,
      );
    });
  }

  /**
   * Newest first. Check `request` before showing these to the person: their access may have
   * changed since. Kernel.notifications() does.
   */
  async recent(userId: string): Promise<Notification[]> {
    const rows = await this.db.read((tx) =>
      tx.query<Omit<Notification, "id" | "resource" | "request"> & Record<string, string | null>>(
        `SELECT seq::text, type, text, link, resource, request, to_json(at)#>>'{}' AS at,
           read_at IS NOT NULL AS read
         FROM unchained.notifications WHERE user_id = $1
         ORDER BY notifications.seq DESC LIMIT ${MAX_RECENT}`,
        [userId],
      ),
    );
    return rows.map(({ seq, resource, request, ...n }) => ({
      ...(n as Omit<Notification, "id">),
      id: Number(seq),
      ...(resource ? { resource } : {}),
      ...(request ? { request } : {}),
    }));
  }

  /** Marks some, or everything up to now, as read. Other people's are never touched. */
  async markRead(userId: string, ids?: number[]): Promise<void> {
    await this.db.write((tx) =>
      tx.query(
        `UPDATE unchained.notifications SET read_at = now()
         WHERE user_id = $1 AND read_at IS NULL AND ($2::text IS NULL
           OR seq IN (SELECT json_array_elements_text($2::text::json)::bigint))`,
        [userId, ids ? JSON.stringify(ids) : null],
      ),
    );
  }

  /** Takes messages that are due. Each is tried again after `seconds` unless it gets removed. */
  async claim(seconds: number, limit = 10): Promise<Delivery[]> {
    const rows = await this.db.write((tx) =>
      tx.query<Omit<Delivery, "seq"> & { seq: string }>(
        `UPDATE unchained.webhook_outbox o
         SET attempts = attempts + 1, next_at = now() + $1::text::interval
         FROM (SELECT seq, target FROM unchained.webhook_outbox WHERE next_at <= now()
               ORDER BY next_at LIMIT ${limit} FOR UPDATE SKIP LOCKED) due
         WHERE o.seq = due.seq AND o.target = due.target
         RETURNING o.seq::text, o.target, o.body, o.attempts`,
        [`${seconds} seconds`],
      ),
    );
    return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
  }

  async postpone(d: Delivery, seconds: number): Promise<void> {
    await this.db.write((tx) =>
      tx.query(
        `UPDATE unchained.webhook_outbox SET next_at = now() + $3::text::interval
         WHERE seq = $1::text::bigint AND target = $2`,
        [String(d.seq), d.target, `${seconds} seconds`],
      ),
    );
  }

  async remove(d: Delivery): Promise<void> {
    await this.db.write((tx) =>
      tx.query(
        "DELETE FROM unchained.webhook_outbox WHERE seq = $1::text::bigint AND target = $2",
        [String(d.seq), d.target],
      ),
    );
  }

  /** Seconds until the next message is due, or null when none is waiting. */
  async nextDue(): Promise<number | null> {
    const [r] = await this.db.read((tx) =>
      tx.query<{ wait: number | null }>(
        `SELECT extract(epoch FROM min(next_at) - now())::float8 AS wait
         FROM unchained.webhook_outbox`,
      ),
    );
    return r?.wait == null ? null : Math.max(0, r.wait);
  }
}
