import { randomUUID } from "node:crypto";
import type { Role } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";

export const grantsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.role_grants (
     id text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     role text NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL, ended_at timestamptz)`,
  "CREATE INDEX IF NOT EXISTS role_grants_user ON unchained.role_grants (user_id, expires_at)",
  `CREATE TABLE IF NOT EXISTS unchained.role_use (
     user_id text NOT NULL REFERENCES unchained.users(id), role text NOT NULL,
     since timestamptz NOT NULL DEFAULT now(), used_at timestamptz, PRIMARY KEY (user_id, role))`,
  // Roles given before use was recorded count from now, so they aren't reported as unused at once.
  `INSERT INTO unchained.role_use (user_id, role)
     SELECT u.id, jsonb_array_elements_text(u.roles::jsonb) FROM unchained.users u
     ON CONFLICT DO NOTHING`,
];

/** Every role user "u" holds right now. Expiry is checked on each read, so nothing has to end it. */
const HELD = `
  SELECT jsonb_array_elements_text(u.roles::jsonb) AS role, NULL::timestamptz AS expires_at
  UNION ALL
  SELECT g.role, g.expires_at FROM unchained.role_grants g
  WHERE g.user_id = u.id AND g.ended_at IS NULL AND g.expires_at > now()`;

/** Selects the roles user "u" holds right now as JSON text. */
export const ROLES_NOW = `(SELECT COALESCE(json_agg(DISTINCT h.role), '[]')::text
  FROM (${HELD}) h) AS roles`;

export interface TemporaryRole {
  id: string;
  role: Role;
  expiresAt: string;
}
export interface UnusedRole {
  person: { id: string; name: string; email: string };
  role: Role;
  since: string;
  lastUsed: string | null;
  expiresAt: string | null;
}

/** Temporary roles, and when each role was last used. */
export class Grants {
  /** The day each role was last recorded, so use costs one write per role, person and day. */
  private recorded = new Map<string, number>();

  constructor(private db: Db) {}

  async add(tx: Tx, userId: string, role: Role, hours: number): Promise<string> {
    const [g] = await tx.query<{ expires: string }>(
      `INSERT INTO unchained.role_grants (id, user_id, role, expires_at)
       VALUES ($1, $2, $3, now() + $4::text::int * interval '1 hour')
       RETURNING to_json(expires_at)#>>'{}' AS expires`,
      [randomUUID(), userId, role, String(hours)],
    );
    await this.started(tx, userId, [role]);
    return g?.expires as string;
  }

  /** Starts counting use afresh for roles someone was just given. */
  async started(tx: Tx, userId: string, roles: Role[]): Promise<void> {
    for (const role of roles) {
      this.recorded.delete(`${userId} ${role}`);
      await tx.query(
        `INSERT INTO unchained.role_use (user_id, role) VALUES ($1, $2)
         ON CONFLICT (user_id, role) DO UPDATE SET since = now(), used_at = NULL`,
        [userId, role],
      );
    }
  }

  /** Ends someone's temporary roles: one by its id, those for some roles, or all of them. */
  async end(tx: Tx, userId: string, which: { id?: string; roles?: Role[] } = {}): Promise<Role[]> {
    const rows = await tx.query<{ role: Role }>(
      `UPDATE unchained.role_grants SET ended_at = now()
       WHERE user_id = $1 AND ended_at IS NULL AND expires_at > now()
         AND ($2::text IS NULL OR id = $2)
         AND ($3::text IS NULL OR $3::jsonb ? role) RETURNING role`,
      [userId, which.id ?? null, which.roles ? JSON.stringify(which.roles) : null],
    );
    return rows.map((r) => r.role);
  }

  /** Temporary roles in force now, by person. */
  async current(tx: Tx, userId?: string): Promise<Map<string, TemporaryRole[]>> {
    const rows = await tx.query<{ id: string; user_id: string; role: Role; expires: string }>(
      `SELECT id, user_id, role, to_json(expires_at)#>>'{}' AS expires
       FROM unchained.role_grants
       WHERE ended_at IS NULL AND expires_at > now() AND ($1::text IS NULL OR user_id = $1)
       ORDER BY expires_at`,
      [userId ?? null],
    );
    const out = new Map<string, TemporaryRole[]>();
    for (const { user_id, expires, id, role } of rows) {
      out.set(user_id, [...(out.get(user_id) ?? []), { id, role, expiresAt: expires }]);
    }
    return out;
  }

  async ofPerson(userId: string): Promise<TemporaryRole[]> {
    return (await this.db.read((tx) => this.current(tx, userId))).get(userId) ?? [];
  }

  /** Notes that a role was used. Never delays or fails the request that used it. */
  used(userId: string, role: Role): void {
    const key = `${userId} ${role}`;
    const today = Math.floor(Date.now() / 86_400_000);
    if (this.recorded.get(key) === today) return;
    this.recorded.set(key, today);
    this.db
      .write((tx) =>
        tx.query(
          `INSERT INTO unchained.role_use (user_id, role, used_at) VALUES ($1, $2, now())
           ON CONFLICT (user_id, role) DO UPDATE SET used_at = now()`,
          [userId, role],
        ),
      )
      .catch((e) => {
        this.recorded.delete(key);
        console.error("[unchained] couldn't record role use:", e);
      });
  }

  /** Roles active people hold but haven't used for this many days, longest first. */
  async unused(days: number): Promise<UnusedRole[]> {
    const rows = await this.db.read((tx) =>
      tx.query<Record<string, string>>(
        `SELECT u.id, u.name, u.email, h.role, to_json(s.since)#>>'{}' AS since,
           to_json(s.used_at)#>>'{}' AS used, to_json(h.expires_at)#>>'{}' AS expires
         FROM unchained.users u CROSS JOIN LATERAL (${HELD}) h
         JOIN unchained.role_use s ON s.user_id = u.id AND s.role = h.role
         WHERE u.active AND COALESCE(s.used_at, s.since) < now() - $1::text::int * interval '1 day'
         ORDER BY COALESCE(s.used_at, s.since), u.name, h.role`,
        [String(days)],
      ),
    );
    return rows.map((r) => ({
      person: { id: r.id as string, name: r.name as string, email: r.email as string },
      role: r.role as string,
      since: r.since as string,
      lastUsed: r.used ?? null,
      expiresAt: r.expires ?? null,
    }));
  }
}
