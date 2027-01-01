import { createHash, randomBytes } from "node:crypto";
import type { Db, Tx } from "../db/types.ts";
import type { AgentClient, Agents, NewAgent } from "./agents.ts";
import type { People } from "./people.ts";
import { hashToken } from "./sessions.ts";

export const oauthSchema = [
  // Programs that registered themselves. Programs identified by a web address aren't stored.
  `CREATE TABLE IF NOT EXISTS unchained.oauth_clients (
     id text PRIMARY KEY, name text NOT NULL, redirect_uris text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now())`,
  "ALTER TABLE unchained.oauth_clients ADD COLUMN IF NOT EXISTS seen_at timestamptz",
  "CREATE INDEX IF NOT EXISTS agents_client ON unchained.agents (client_id)",
  `CREATE TABLE IF NOT EXISTS unchained.oauth_codes (
     hash text PRIMARY KEY, client_id text NOT NULL, redirect_uri text NOT NULL,
     challenge text NOT NULL, audience text NOT NULL,
     user_id text NOT NULL REFERENCES unchained.users(id), approved text NOT NULL,
     expires_at timestamptz NOT NULL, used_at timestamptz,
     agent_id text REFERENCES unchained.agents(id))`,
  `CREATE TABLE IF NOT EXISTS unchained.oauth_tokens (
     hash text PRIMARY KEY, kind text NOT NULL, audience text NOT NULL,
     agent_id text NOT NULL REFERENCES unchained.agents(id),
     expires_at timestamptz NOT NULL, used_at timestamptz)`,
  "CREATE INDEX IF NOT EXISTS oauth_tokens_agent ON unchained.oauth_tokens (agent_id)",
];

export interface RegisteredClient {
  id: string;
  name: string;
  redirectUris: string[];
}
/** What a person agreed to on the consent screen. */
export type Approved = Omit<NewAgent, "owner"> & { site: string };
export interface NewCode {
  clientId: string;
  redirectUri: string;
  challenge: string;
  audience: string;
  userId: string;
  approved: Approved;
}
export interface Tokens {
  access: string;
  refresh: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  canPropose: boolean;
}

const CODE_SECONDS = 60;
const ACCESS_SECONDS = 15 * 60;
/**
 * Registration is open to anyone, so clients that nobody connected don't stay long, and only so
 * many are kept. The oldest make room, because refusing new ones would let anyone block everyone.
 */
const MAX_UNUSED_CLIENTS = 1000;
const UNUSED_CLIENT_HOURS = 24;

const secret = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;
export const challengeOf = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");

/** The short-lived side of OAuth. What a person agreed to lives on as an ordinary agent. */
export class OAuthStore {
  constructor(
    private db: Db,
    private agents: Agents,
    private people: People,
  ) {}

  async register(name: string, redirectUris: string[]): Promise<RegisteredClient> {
    const id = secret("ucc_");
    await this.db.write(async (tx) => {
      // Those a signed-in person is looking at right now are the last to go.
      await tx.query(
        `WITH unused AS (
           SELECT id, seen_at, created_at FROM unchained.oauth_clients c
           WHERE NOT EXISTS (SELECT 1 FROM unchained.agents a WHERE a.client_id = c.id))
         DELETE FROM unchained.oauth_clients WHERE id IN (
           SELECT id FROM unused
             WHERE COALESCE(seen_at, created_at) < now() - interval '${UNUSED_CLIENT_HOURS} hours'
           UNION ALL
           (SELECT id FROM unused ORDER BY seen_at DESC NULLS LAST, created_at DESC
            OFFSET ${MAX_UNUSED_CLIENTS - 1}))`,
      );
      await tx.query(
        "INSERT INTO unchained.oauth_clients (id, name, redirect_uris) VALUES ($1, $2, $3)",
        [id, name, JSON.stringify(redirectUris)],
      );
    });
    return { id, name, redirectUris };
  }

  /** Keeps a client that a signed-in person is deciding about. */
  async seen(id: string): Promise<void> {
    await this.db.write((tx) =>
      tx.query("UPDATE unchained.oauth_clients SET seen_at = now() WHERE id = $1", [id]),
    );
  }

  async client(id: string): Promise<RegisteredClient | null> {
    const [c] = await this.db.read((tx) =>
      tx.query<{ name: string; redirect_uris: string }>(
        "SELECT name, redirect_uris FROM unchained.oauth_clients WHERE id = $1",
        [id],
      ),
    );
    return c ? { id, name: c.name, redirectUris: JSON.parse(c.redirect_uris) as string[] } : null;
  }

  async createCode(c: NewCode): Promise<string> {
    const code = secret("");
    await this.db.write((tx) =>
      tx.query(
        `INSERT INTO unchained.oauth_codes
           (hash, client_id, redirect_uri, challenge, audience, user_id, approved, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '${CODE_SECONDS} seconds')`,
        [
          ...[hashToken(code), c.clientId, c.redirectUri, c.challenge, c.audience, c.userId],
          JSON.stringify(c.approved),
        ],
      ),
    );
    return code;
  }

  /** Exchanges a code for tokens, once. This is the moment the agent starts to exist. */
  async redeem(q: {
    code: string;
    clientId: string;
    redirectUri: string;
    verifier: string;
  }): Promise<Tokens | null> {
    const hash = hashToken(q.code);
    return this.db.write(async (tx) => {
      const [c] = await tx.query<Record<string, string> & { fresh: boolean }>(
        `UPDATE unchained.oauth_codes SET used_at = now() WHERE hash = $1 AND used_at IS NULL
         RETURNING client_id, redirect_uri, challenge, audience, user_id, approved,
           expires_at > now() AS fresh`,
        [hash],
      );
      if (!c) {
        // A code that is used twice was probably stolen, so what the first use gave out ends too.
        const [used] = await tx.query<{ agent_id: string | null }>(
          "SELECT agent_id FROM unchained.oauth_codes WHERE hash = $1",
          [hash],
        );
        if (used?.agent_id) await this.agents.end(tx, used.agent_id, "Its sign-in was replayed.");
        return null;
      }
      const matches =
        c.fresh &&
        c.client_id === q.clientId &&
        c.redirect_uri === q.redirectUri &&
        c.challenge === challengeOf(q.verifier);
      const owner = matches ? await this.people.find(tx, c.user_id as string) : null;
      if (!owner) return null;
      const { site, ...limits } = JSON.parse(c.approved as string) as Approved;
      const client: AgentClient = { id: q.clientId, site };
      const agentId = await this.agents.insert(tx, { ...limits, owner }, { client });
      await tx.query("UPDATE unchained.oauth_codes SET agent_id = $2 WHERE hash = $1", [
        hash,
        agentId,
      ]);
      await this.cleanUp(tx);
      return this.issue(tx, agentId, c.audience as string, limits.canPropose);
    });
  }

  /** Exchanges a refresh token for a new pair. Each one works once. */
  async refresh(token: string, clientId: string): Promise<Tokens | null> {
    const hash = hashToken(token);
    return this.db.write(async (tx) => {
      const allowed = await this.agents.ofRefreshToken(tx, hash);
      const [t] = await tx.query<{ agent_id: string; audience: string; can_propose: boolean }>(
        `UPDATE unchained.oauth_tokens t SET used_at = now()
         FROM unchained.agents a JOIN unchained.users u ON u.id = a.owner_id
         WHERE t.hash = $1 AND t.kind = 'refresh' AND t.used_at IS NULL AND t.expires_at > now()
           AND a.id = $3 AND a.id = t.agent_id AND a.client_id = $2 AND a.revoked_at IS NULL
           AND a.expires_at > now() AND u.active
         RETURNING t.agent_id, t.audience, a.can_propose`,
        [hash, clientId, allowed?.id ?? null],
      );
      if (t) return this.issue(tx, t.agent_id, t.audience, t.can_propose);
      const [used] = await tx.query<{ agent_id: string }>(
        `SELECT agent_id FROM unchained.oauth_tokens
         WHERE hash = $1 AND kind = 'refresh' AND used_at IS NOT NULL`,
        [hash],
      );
      // Two parties hold the same token and we can't tell which one is honest, so both lose it.
      if (used) {
        await this.agents.end(tx, used.agent_id, "An old token was used again; it may be stolen.");
      }
      return null;
    });
  }

  /** Disconnects the agent a token belongs to, when its own program asks for it. */
  async revoke(token: string, clientId: string): Promise<void> {
    await this.db.write(async (tx) => {
      const [t] = await tx.query<{ agent_id: string }>(
        `SELECT t.agent_id FROM unchained.oauth_tokens t
         JOIN unchained.agents a ON a.id = t.agent_id WHERE t.hash = $1 AND a.client_id = $2`,
        [hashToken(token), clientId],
      );
      if (t) await this.agents.end(tx, t.agent_id, "Its program signed out.");
    });
  }

  private async issue(
    tx: Tx,
    agentId: string,
    audience: string,
    canPropose: boolean,
  ): Promise<Tokens> {
    const access = secret("uct_");
    const refresh = secret("ucr_");
    // Only the newest access token works. A refresh token lasts as long as the agent itself.
    await tx.query("DELETE FROM unchained.oauth_tokens WHERE agent_id = $1 AND kind = 'access'", [
      agentId,
    ]);
    await tx.query(
      `INSERT INTO unchained.oauth_tokens (hash, kind, audience, agent_id, expires_at)
       SELECT $1, 'access', $3, a.id,
              LEAST(a.expires_at, now() + interval '${ACCESS_SECONDS} seconds')
         FROM unchained.agents a WHERE a.id = $4
       UNION ALL
       SELECT $2, 'refresh', $3, a.id, a.expires_at FROM unchained.agents a WHERE a.id = $4`,
      [hashToken(access), hashToken(refresh), audience, agentId],
    );
    return { access, refresh, expiresIn: ACCESS_SECONDS, canPropose };
  }

  private async cleanUp(tx: Tx): Promise<void> {
    await tx.query("DELETE FROM unchained.oauth_codes WHERE expires_at < now() - interval '1 day'");
    await tx.query("DELETE FROM unchained.oauth_tokens WHERE expires_at < now()");
  }
}
