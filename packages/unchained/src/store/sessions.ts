import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Human } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";
import { ROLES_NOW } from "./grants.ts";
import { toHuman, type UserRow } from "./people.ts";

export const sessionsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.sessions (
     token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     expires_at timestamptz NOT NULL)`,
  `ALTER TABLE unchained.sessions
     ADD COLUMN IF NOT EXISTS id text, ADD COLUMN IF NOT EXISTS device text,
     ADD COLUMN IF NOT EXISTS mfa boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS seen_at timestamptz NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS idle_at timestamptz NOT NULL DEFAULT now()`,
  "CREATE INDEX IF NOT EXISTS sessions_user ON unchained.sessions (user_id)",
];

/** Tokens are stored only as hashes, so a leaked database can't be used to sign in. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

const LIVE = "s.expires_at > now() AND s.idle_at > now()";

export interface SessionInfo {
  id: string;
  /** The browser's own description of itself, as sent when signing in. */
  device: string;
  mfa: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export class Sessions {
  constructor(private db: Db) {}

  /** Returns the token once. Only its hash is stored. */
  async create(
    userId: string,
    o: { hours: number; idleMinutes: number; device?: string },
  ): Promise<string> {
    const token = newToken();
    await this.db.write(async (tx) => {
      await tx.query("DELETE FROM unchained.sessions s WHERE s.expires_at < now()");
      await tx.query(
        `INSERT INTO unchained.sessions (token_hash, id, user_id, device, expires_at, idle_at)
         VALUES ($1, $2, $3, $4, now() + $5::text::float * interval '1 hour',
           now() + $6::text::float * interval '1 minute')`,
        [
          hashToken(token),
          randomUUID(),
          userId,
          (o.device ?? "").slice(0, 300),
          String(o.hours),
          String(o.idleMinutes),
        ],
      );
    });
    return token;
  }

  /** The person behind a token. Using a session pushes its idle limit back, saved once a minute. */
  async get(
    token: string,
    idleMinutes: number,
  ): Promise<{ id: string; user: Human; mfaEnabled: boolean } | null> {
    const hash = hashToken(token);
    const [row] = await this.db.read((tx) =>
      tx.query<UserRow & { session: string; mfa: boolean; enabled: boolean; touch: boolean }>(
        `SELECT u.id, u.email, u.name, ${ROLES_NOW}, s.id AS session, s.mfa,
           s.seen_at < now() - interval '1 minute' AS touch,
           EXISTS (SELECT 1 FROM unchained.mfa m
             WHERE m.user_id = u.id AND m.secret IS NOT NULL) AS enabled
         FROM unchained.sessions s JOIN unchained.users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND ${LIVE} AND u.active`,
        [hash],
      ),
    );
    if (!row) return null;
    if (row.touch) {
      await this.db.write((tx) =>
        tx.query(
          `UPDATE unchained.sessions SET seen_at = now(),
             idle_at = now() + $2::text::float * interval '1 minute' WHERE token_hash = $1`,
          [hash, String(idleMinutes)],
        ),
      );
    }
    return {
      id: row.session,
      user: { ...toHuman(row), mfa: row.mfa },
      mfaEnabled: row.enabled,
    };
  }

  /**
   * Swaps the token when what the session may do changes, so a token seen earlier is useless.
   * The session keeps its place in the list and its absolute end. Null if it is already over.
   */
  async renew(token: string, mfa: boolean): Promise<string | null> {
    const next = newToken();
    const rows = await this.db.write((tx) =>
      tx.query(
        `UPDATE unchained.sessions s SET token_hash = $2, mfa = $3::text::boolean
         WHERE s.token_hash = $1 AND ${LIVE} RETURNING id`,
        [hashToken(token), hashToken(next), String(mfa)],
      ),
    );
    return rows.length ? next : null;
  }

  async list(userId: string): Promise<SessionInfo[]> {
    return this.db.read((tx) =>
      tx.query<SessionInfo>(
        `SELECT s.id, s.device, s.mfa, to_json(s.created_at)#>>'{}' AS "createdAt",
           to_json(s.seen_at)#>>'{}' AS "lastSeenAt", to_json(s.expires_at)#>>'{}' AS "expiresAt"
         FROM unchained.sessions s WHERE s.user_id = $1 AND ${LIVE} ORDER BY s.seen_at DESC`,
        [userId],
      ),
    );
  }

  async end(token: string): Promise<void> {
    await this.db.write((tx) =>
      tx.query("DELETE FROM unchained.sessions WHERE token_hash = $1", [hashToken(token)]),
    );
  }

  /** Ends someone's sessions: one by its id, all except one, or all of them. */
  async endFor(tx: Tx, userId: string, which: { id?: string; except?: string } = {}) {
    const rows = await tx.query(
      `DELETE FROM unchained.sessions WHERE user_id = $1
         AND ($2::text IS NULL OR id = $2) AND ($3::text IS NULL OR id <> $3) RETURNING id`,
      [userId, which.id ?? null, which.except ?? null],
    );
    return rows.length;
  }
}
