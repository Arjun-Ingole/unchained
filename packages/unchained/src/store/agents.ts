import { randomBytes, randomUUID } from "node:crypto";
import type { Agent, Human } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";
import type { AuditEvent, AuditLog } from "./audit.ts";
import type { People } from "./people.ts";
import { hashToken } from "./sessions.ts";
import { withdrawRequests } from "./withdraw.ts";

export const agentsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.agents (
     id text PRIMARY KEY, token_hash text UNIQUE NOT NULL, name text NOT NULL,
     owner_id text NOT NULL REFERENCES unchained.users(id), resources text NOT NULL,
     can_propose boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL, revoked_at timestamptz)`,
  // Agents connected through OAuth have no token of their own. See store/oauth.ts.
  "ALTER TABLE unchained.agents ALTER COLUMN token_hash DROP NOT NULL",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS client_id text",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS client_site text",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS last_used_at timestamptz",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS mfa boolean NOT NULL DEFAULT false",
  "CREATE INDEX IF NOT EXISTS agents_owner ON unchained.agents (owner_id)",
];

export interface NewAgent {
  name: string;
  owner: Human;
  resources: string[];
  canPropose: boolean;
  days: number;
  /** The owner had passed two-factor authentication when they connected it. */
  mfa: boolean;
}
/** The program an OAuth agent belongs to, and the site it sends people back to. */
export interface AgentClient {
  id: string;
  site: string;
}

/** How exact "last used" is. Recording every request would cost a write for each. */
const USE_MINUTES = 5;

const withdrawn = (n: number) =>
  n ? `, with ${n} waiting ${n === 1 ? "request" : "requests"}` : "";

const LIVE = "revoked_at IS NULL AND expires_at > now()";

export class Agents {
  private noted = new Map<string, number>();

  /**
   * Decides whether an agent may act at all, given its owner now and how it was connected. One
   * that may not is never returned from here. Set by the kernel, which knows the app's rules.
   */
  gate: (owner: Human, mfa: boolean) => boolean = () => true;

  constructor(
    private db: Db,
    private audit: AuditLog,
    private people: People,
  ) {}

  async create(a: NewAgent): Promise<{ id: string; token: string }> {
    const token = `uca_${randomBytes(32).toString("base64url")}`;
    const id = await this.db.write((tx) => this.insert(tx, a, { token }));
    return { id, token };
  }

  /** Adds an agent that signs in with its own token, or through an OAuth client. */
  async insert(
    tx: Tx,
    a: NewAgent,
    how: { token: string } | { client: AgentClient },
  ): Promise<string> {
    const id = randomUUID();
    const client = "client" in how ? how.client : null;
    await tx.query(
      `INSERT INTO unchained.agents
         (id, token_hash, name, owner_id, resources, can_propose, expires_at, client_id, client_site,
          mfa)
       VALUES ($1, $2, $3, $4, $5, $6::text::boolean, $7::text::timestamptz, $8, $9,
         $10::text::boolean)`,
      [
        id,
        "token" in how ? hashToken(how.token) : null,
        a.name,
        a.owner.id,
        JSON.stringify(a.resources),
        String(a.canPropose),
        new Date(Date.now() + a.days * 86_400_000).toISOString(),
        client?.id ?? null,
        client?.site ?? null,
        String(a.mfa),
      ],
    );
    const limits = `${a.resources.join(", ")}${a.canPropose ? " (can propose)" : " (read only)"}`;
    await this.audit.append(tx, {
      kind: "agent_created",
      actor: { kind: "human", id: a.owner.id, name: a.owner.name },
      detail: `${a.name}${client ? ` at ${client.site}` : ""}: ${limits}`,
    });
    return id;
  }

  private async find(tx: Tx, clause: string, params: string[]): Promise<Agent | null> {
    const [a] = await tx.query<{
      id: string;
      name: string;
      owner_id: string;
      resources: string;
      can_propose: boolean;
      mfa: boolean;
    }>(
      `SELECT id, name, owner_id, resources, can_propose, mfa FROM unchained.agents
       WHERE ${clause} AND ${LIVE}`,
      params,
    );
    const owner = a && (await this.people.find(tx, a.owner_id));
    if (!a || !owner || !this.gate(owner, a.mfa)) return null;
    return {
      kind: "agent",
      id: a.id,
      name: a.name,
      owner,
      resources: JSON.parse(a.resources) as string[],
      canPropose: a.can_propose,
    };
  }

  private where(clause: string, params: string[]): Promise<Agent | null> {
    return this.db.read((tx) => this.find(tx, clause, params));
  }

  /** The agent a refresh token that is still unused belongs to, if it may act. */
  ofRefreshToken = (tx: Tx, hash: string) =>
    this.find(
      tx,
      `id = (SELECT agent_id FROM unchained.oauth_tokens
             WHERE hash = $1 AND kind = 'refresh' AND used_at IS NULL)`,
      [hash],
    );

  /** `audience` is this server's MCP address. OAuth tokens issued for any other are refused. */
  async byToken(token: string, audience = ""): Promise<Agent | null> {
    const agent = await this.authenticate(hashToken(token), token.startsWith("uct_"), audience);
    if (agent) this.used(agent.id);
    return agent;
  }

  /** Notes that an agent is in use. Never delays or fails the request that uses it. */
  private used(id: string): void {
    const now = Date.now();
    if (now - (this.noted.get(id) ?? 0) < USE_MINUTES * 60_000) return;
    this.noted.set(id, now);
    this.db
      .write((tx) =>
        tx.query("UPDATE unchained.agents SET last_used_at = now() WHERE id = $1", [id]),
      )
      .catch((e) => console.error("[unchained] couldn't record agent use:", e));
  }

  private authenticate(hash: string, oauth: boolean, audience: string): Promise<Agent | null> {
    if (!oauth) return this.where("token_hash = $1", [hash]);
    return this.where(
      `id = (SELECT agent_id FROM unchained.oauth_tokens t
             WHERE t.hash = $1 AND t.kind = 'access' AND t.audience = $2 AND t.expires_at > now())`,
      [hash, audience],
    );
  }

  /** A live agent, which can't be ended until this transaction is. */
  async hold(tx: Tx, id: string): Promise<Agent | null> {
    await tx.query("SELECT 1 FROM unchained.agents WHERE id = $1 FOR SHARE", [id]);
    return this.find(tx, "id = $1", [id]);
  }

  byId = (id: string) => this.where("id = $1", [id]);

  /** Whether this person ever connected one. */
  async anyOf(ownerId: string): Promise<boolean> {
    const found = await this.db.read((tx) =>
      tx.query("SELECT 1 FROM unchained.agents WHERE owner_id = $1 LIMIT 1", [ownerId]),
    );
    return found.length > 0;
  }

  async ownedBy(owner: Human) {
    const rows = await this.db.read((tx) =>
      tx.query<{
        id: string;
        name: string;
        resources: string;
        can_propose: boolean;
        site: string | null;
        created: string;
        used: string | null;
        expires: string;
        mfa: boolean;
      }>(
        `SELECT id, name, resources, can_propose, mfa, client_site AS site,
           to_json(created_at)#>>'{}' AS created, to_json(last_used_at)#>>'{}' AS used, to_json(expires_at)#>>'{}' AS expires
         FROM unchained.agents WHERE owner_id = $1 AND ${LIVE} ORDER BY created_at DESC`,
        [owner.id],
      ),
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      resources: JSON.parse(r.resources) as string[],
      canPropose: r.can_propose,
      /** Where it connected from, for agents that were connected by address. */
      site: r.site,
      createdAt: r.created,
      /** Exact to a few minutes. Null if it has never been used. */
      lastUsedAt: r.used,
      expiresAt: r.expires,
      /** It was connected without two-factor, which its owner now needs. */
      blocked: !this.gate(owner, r.mfa),
    }));
  }

  async revoke(owner: Human, id: string): Promise<boolean> {
    const actor = { kind: "human" as const, id: owner.id, name: owner.name };
    return this.db.write(async (tx) => {
      const [a] = await tx.query<{ name: string }>(
        `UPDATE unchained.agents SET revoked_at = now()
         WHERE id = $1 AND owner_id = $2 AND revoked_at IS NULL RETURNING name`,
        [id, owner.id],
      );
      if (a) {
        const detail = `${a.name}${withdrawn(await withdrawRequests(tx, id))}`;
        await this.audit.append(tx, { kind: "agent_revoked", actor, detail });
      }
      return !!a;
    });
  }

  /** When someone's two-factor is removed, agents connected with it no longer count as such. */
  async forgetMfa(tx: Tx, ownerId: string): Promise<void> {
    // Before the agents, so an agent made from a code at this very moment is caught below.
    await tx.query("DELETE FROM unchained.oauth_codes WHERE user_id = $1 AND used_at IS NULL", [
      ownerId,
    ]);
    await tx.query("UPDATE unchained.agents SET mfa = false WHERE owner_id = $1", [ownerId]);
  }

  /** Ends an agent on its own account, such as when its program signs out. */
  async end(tx: Tx, id: string, why: string): Promise<void> {
    const [a] = await tx.query<{ name: string; owner_id: string; owner: string }>(
      `UPDATE unchained.agents a SET revoked_at = now() FROM unchained.users u
       WHERE a.id = $1 AND a.revoked_at IS NULL AND u.id = a.owner_id
       RETURNING a.name, a.owner_id, u.name AS owner`,
      [id],
    );
    if (!a) return;
    const actor: AuditEvent["actor"] = {
      ...{ kind: "agent", id, name: a.name },
      ...{ owner: a.owner, ownerId: a.owner_id },
    };
    const detail = `${a.name}${withdrawn(await withdrawRequests(tx, id))}. ${why}`;
    await this.audit.append(tx, { kind: "agent_revoked", actor, detail });
  }
}
