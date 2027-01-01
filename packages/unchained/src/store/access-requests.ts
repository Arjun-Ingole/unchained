import { randomUUID } from "node:crypto";
import type { Role } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";

export const accessRequestsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.access_requests (
     id text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     role text NOT NULL, reason text NOT NULL, hours int,
     status text NOT NULL DEFAULT 'pending', decided_by text, note text,
     created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS access_requests_pending
     ON unchained.access_requests (user_id, role) WHERE status = 'pending'`,
];

export interface AccessRequest {
  id: string;
  person: { id: string; name: string; email: string };
  role: Role;
  reason: string;
  /** How long the role is wanted for, counted from the approval. Null means until removed. */
  hours: number | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  decidedBy: string | null;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
}

const COLUMNS = `r.id, r.role, r.reason, r.hours, r.status, r.decided_by AS "decidedBy", r.note,
  to_json(r.created_at)#>>'{}' AS "createdAt", to_json(r.decided_at)#>>'{}' AS "decidedAt",
  u.id AS user_id, u.name, u.email`;

/** Requests from people for a role. */
export class AccessRequests {
  constructor(private db: Db) {}

  /** Returns null if the person already has a pending request for this role. */
  async create(
    tx: Tx,
    r: { userId: string; role: Role; reason: string; hours: number | null },
  ): Promise<string | null> {
    const rows = await tx.query<{ id: string }>(
      `INSERT INTO unchained.access_requests (id, user_id, role, reason, hours)
       VALUES ($1, $2, $3, $4, $5::text::int) ON CONFLICT DO NOTHING RETURNING id`,
      [randomUUID(), r.userId, r.role, r.reason, r.hours === null ? null : String(r.hours)],
    );
    return rows[0]?.id ?? null;
  }

  private async where(tx: Tx, clause: string, value: string): Promise<AccessRequest[]> {
    const rows = await tx.query<
      Omit<AccessRequest, "person"> & { user_id: string; name: string; email: string }
    >(
      `SELECT ${COLUMNS} FROM unchained.access_requests r
       JOIN unchained.users u ON u.id = r.user_id
       WHERE ${clause} ORDER BY (r.status = 'pending') DESC, r.created_at DESC LIMIT 200`,
      [value],
    );
    return rows.map(({ user_id, name, email, ...r }) => ({
      ...r,
      person: { id: user_id, name, email },
    }));
  }

  async find(tx: Tx, id: string): Promise<AccessRequest | null> {
    return (await this.where(tx, "r.id = $1", id))[0] ?? null;
  }

  /** Everyone's requests, or one person's. */
  list(userId?: string): Promise<AccessRequest[]> {
    return this.db.read((tx) =>
      userId ? this.where(tx, "r.user_id = $1", userId) : this.where(tx, "$1 = ''", ""),
    );
  }

  /** Call it inside people.change(), after checking that the request is still pending. */
  async close(
    tx: Tx,
    id: string,
    status: "approved" | "rejected" | "cancelled",
    by: string,
    note: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE unchained.access_requests
       SET status = $2, decided_by = $3, note = $4, decided_at = now() WHERE id = $1`,
      [id, status, by, note],
    );
  }

  /** Withdraws everything a person is still waiting for. */
  async cancelAll(tx: Tx, userId: string, by: string): Promise<void> {
    await tx.query(
      `UPDATE unchained.access_requests SET status = 'cancelled', decided_by = $2, decided_at = now()
       WHERE user_id = $1 AND status = 'pending'`,
      [userId, by],
    );
  }
}
