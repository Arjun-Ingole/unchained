import { randomUUID } from "node:crypto";
import type { Human, Link } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";
import type { AuditEvent, AuditLog } from "./audit.ts";
import { Cipher, signer } from "./crypto.ts";
import { ROLES_NOW } from "./grants.ts";
import { deleteFile } from "./imports.ts";
import { toHuman } from "./people.ts";
import { WITHDRAWN } from "./withdraw.ts";

export interface Proposal {
  id: string;
  resource: string;
  /** Null while the record doesn't exist yet. Set once a request to create it is done. */
  record: string | null;
  title: string;
  action: string;
  /** Null if it can't be decrypted, because it was altered or the app's secret changed. */
  input: Record<string, unknown> | null;
  reason: string;
  /** Hash of the row when this was requested. Execution stops if the row has changed. */
  version: string | null;
  /** With every role they hold right now, including temporary ones. */
  requester: Human;
  agent: { id: string; name: string } | null;
  /**
   * "withdrawn": its agent ended, or its file expired, before anyone decided. "unknown": it was approved and started, but
   * nobody knows how it ended. Only a call to another service can be tried again: see Calls.
   */
  status: "pending" | "executing" | "done" | "failed" | "rejected" | "withdrawn" | "unknown";
  /** Whether a second person has to approve. Settled when it was asked, so roles can't change it. */
  peer: boolean;
  decidedBy: string | null;
  decidedById: string | null;
  /** Why it ended this way, or what the action says about its result. */
  note: string | null;
  link: Link | null;
  createdAt: string;
}

export const proposalsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.proposals (
     id text PRIMARY KEY, resource text NOT NULL, record text NOT NULL, title text NOT NULL,
     action text NOT NULL, input text NOT NULL, reason text NOT NULL, version text NOT NULL,
     requester_id text NOT NULL REFERENCES unchained.users(id),
     agent_id text REFERENCES unchained.agents(id),
     status text NOT NULL DEFAULT 'pending', decided_by text, note text,
     created_at timestamptz NOT NULL DEFAULT now())`,
  "ALTER TABLE unchained.proposals ALTER COLUMN record DROP NOT NULL",
  "ALTER TABLE unchained.proposals ALTER COLUMN version DROP NOT NULL",
  `ALTER TABLE unchained.proposals ADD COLUMN IF NOT EXISTS decided_by_id text,
     ADD COLUMN IF NOT EXISTS peer boolean NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS fingerprint text,
     ADD COLUMN IF NOT EXISTS started_at timestamptz,
     ADD COLUMN IF NOT EXISTS link text`,
  "CREATE INDEX IF NOT EXISTS proposals_recent ON unchained.proposals (created_at DESC)",
  "CREATE INDEX IF NOT EXISTS proposals_waiting ON unchained.proposals (requester_id) WHERE status IN ('pending', 'executing')",
];

export type NewProposal = Omit<
  Proposal,
  "id" | "input" | "status" | "decidedBy" | "decidedById" | "note" | "link" | "createdAt"
> & {
  input: Record<string, unknown>;
};

const WAITING = "p.status IN ('pending', 'executing')";
const NEWEST = "p.created_at DESC, p.id DESC";
/** Room for one full bulk action by an agent, and for several by a person. */
const MAX_WAITING = { agent: 100, person: 500 };
const PAGE = 100;
/** Far longer than any change takes, because the database stops statements after 10 seconds. */
const LOST_AFTER = "15 minutes";
const LOST =
  "The server stopped before it could save how this ended. Check the record: the change may or may not have been made.";
const ENDED = `(SELECT a.id FROM unchained.agents a
  WHERE a.id = p.agent_id AND (a.revoked_at IS NOT NULL OR a.expires_at <= now()))`;

/** The decided requests, newest first. `after` continues where an earlier page ended. */
export interface DecidedQuery {
  after?: string | undefined;
  /** Only requests by this person and their agents. */
  requester?: string | undefined;
}

/** What the encrypted input belongs to. If any of this is changed in the database, it won't open. */
function boundTo(id: string, p: Omit<NewProposal, "input">): string {
  // A new record gets its key when the request is carried out.
  const record = p.action === "create" ? null : p.record;
  const who = [p.requester.id, p.agent?.id ?? null, p.peer];
  return JSON.stringify([id, p.resource, p.action, record, p.version, p.title, p.reason, ...who]);
}

export class Proposals {
  private cipher: Cipher;
  private sign: (text: string) => string;

  constructor(
    private db: Db,
    private audit: AuditLog,
    secret: string,
  ) {
    this.cipher = new Cipher(secret, "proposals");
    this.sign = signer(secret, "proposals");
  }

  /** Call it after people.hold(). See "Locks" in docs/ARCHITECTURE.md. */
  async create(
    tx: Tx,
    given: NewProposal,
    event: AuditEvent,
  ): Promise<{ id: string } | { refused: "duplicate" | "too many" }> {
    const id = randomUUID();
    const p = { ...given, title: given.title.slice(0, 200) };
    const agent = p.agent?.id ?? null;
    const target = [p.requester.id, agent, p.resource, p.record, p.action, p.version];
    // Keyed, because it covers the input. A new reason doesn't make it a different change.
    const fingerprint = this.sign(JSON.stringify([...target, p.input]));
    // One at a time per person, so that parallel requests can't all pass the checks below.
    await tx.query("SELECT pg_advisory_xact_lock(7283912, hashtext($1::text))", [p.requester.id]);
    await this.withdrawEnded(tx, "p.requester_id = $1", [p.requester.id]);
    const [now] = await tx.query<{ same: number; own: number; agents: number; direct: number }>(
      `SELECT count(*) FILTER (WHERE fingerprint = $2)::int AS same,
         count(*) FILTER (WHERE agent_id = $3)::int AS own,
         count(*) FILTER (WHERE agent_id IS NOT NULL)::int AS agents,
         count(*) FILTER (WHERE agent_id IS NULL)::int AS direct
       FROM unchained.proposals p WHERE requester_id = $1 AND ${WAITING}`,
      [p.requester.id, fingerprint, agent],
    );
    if (now?.same) return { refused: "duplicate" };
    // Agents have their own share, so they can't use up their owner's.
    const [mine = 0, all = 0] = agent ? [now?.own, now?.agents] : [0, now?.direct];
    if (mine >= MAX_WAITING.agent || all >= MAX_WAITING.person) return { refused: "too many" };
    await tx.query(
      `INSERT INTO unchained.proposals (id, resource, record, title, action, input, reason,
         version, requester_id, agent_id, peer, fingerprint)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::boolean, $12)`,
      [
        ...[id, p.resource, p.record, p.title, p.action],
        this.cipher.seal(JSON.stringify(p.input), boundTo(id, p)),
        ...[p.reason, p.version, p.requester.id, agent, String(p.peer), fingerprint],
      ],
    );
    await this.audit.append(tx, { ...event, proposal: id });
    return { id };
  }

  /** Whether this person, or an agent of theirs, ever asked for anything. */
  async anyOf(userId: string): Promise<boolean> {
    const found = await this.db.read((tx) =>
      tx.query("SELECT 1 FROM unchained.proposals WHERE requester_id = $1 LIMIT 1", [userId]),
    );
    return found.length > 0;
  }

  /** One request by id, an agent's latest ones, or without a filter everything still waiting. */
  async list(filter: { id?: string; ids?: string[]; agent?: string } = {}): Promise<Proposal[]> {
    if (filter.id) return this.select("p.id = $1", [filter.id]);
    if (filter.ids) {
      const among = "p.id IN (SELECT jsonb_array_elements_text($1::text::jsonb))";
      return this.select(among, [JSON.stringify(filter.ids)]);
    }
    if (!filter.agent) return this.select(WAITING, []);
    const latest = `(${WAITING}) DESC, ${NEWEST} LIMIT 200`;
    return this.select("p.agent_id = $1", [filter.agent], latest);
  }

  /** `next` continues the list. It is sealed, because the last row may be hidden from the reader. */
  async decided(q: DecidedQuery): Promise<{ rows: Proposal[]; next: string | null }> {
    const position = q.after ? this.cipher.open(q.after, "page") : null;
    const [at = null, id = null] = position ? (JSON.parse(position) as string[]) : [];
    const rows = await this.select(
      `NOT (${WAITING}) AND ($1::text IS NULL OR p.requester_id = $1)
         AND ($2::text IS NULL OR (p.created_at, p.id) < ($2::text::timestamptz, $3::text))`,
      [q.requester ?? null, at, id],
      `${NEWEST} LIMIT ${PAGE}`,
    );
    const last = rows.length === PAGE ? rows.at(-1) : undefined;
    const next = last && this.cipher.seal(JSON.stringify([last.createdAt, last.id]), "page");
    return { rows, next: next ?? null };
  }

  private async select(
    where: string,
    params: (string | null)[],
    order = NEWEST,
  ): Promise<Proposal[]> {
    const rows = await this.db.read((tx) =>
      tx.query<Record<string, string | null> & { peer: boolean }>(
        `SELECT p.id, p.resource, p.record, p.title, p.action, p.input, p.reason, p.version,
           p.status, p.peer, p.decided_by, p.decided_by_id, p.note, p.link,
           to_json(p.created_at)#>>'{}' AS created, p.agent_id, a.name AS agent_name,
           u.id AS user_id, u.email, u.name AS user_name, ${ROLES_NOW}
         FROM unchained.proposals p JOIN unchained.users u ON u.id = p.requester_id
         LEFT JOIN unchained.agents a ON a.id = p.agent_id
         WHERE ${where} ORDER BY ${order}`,
        params,
      ),
    );
    return rows.map((r) => {
      const s = r as unknown as Record<string, string>;
      const about = {
        resource: s.resource as string,
        record: r.record ?? null,
        title: s.title as string,
        action: s.action as string,
        reason: s.reason as string,
        version: r.version ?? null,
        peer: r.peer,
        requester: toHuman({
          id: s.user_id as string,
          email: s.email as string,
          name: s.user_name as string,
          roles: s.roles as string,
        }),
        agent: r.agent_id ? { id: r.agent_id, name: r.agent_name ?? "" } : null,
      };
      const id = s.id as string;
      const input = this.cipher.open(s.input as string, boundTo(id, about));
      return {
        ...{ id, ...about },
        input: input === null ? null : (JSON.parse(input) as Record<string, unknown>),
        status: s.status as Proposal["status"],
        decidedBy: r.decided_by ?? null,
        decidedById: r.decided_by_id ?? null,
        note: r.note ?? null,
        link: r.link ? (JSON.parse(r.link) as Link) : null,
        createdAt: s.created as string,
      };
    });
  }

  /** Takes a waiting request to carry it out. False if someone else was first. */
  async claim(tx: Tx, id: string, by: Human): Promise<boolean> {
    const rows = await tx.query(
      `UPDATE unchained.proposals
       SET status = 'executing', started_at = now(), decided_by = $2, decided_by_id = $3
       WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, by.name, by.id],
    );
    return rows.length > 0;
  }

  /** Marks a request with an unknown outcome as running, because someone tries it again. */
  async resume(tx: Tx, id: string): Promise<void> {
    await tx.query(
      `UPDATE unchained.proposals SET status = 'executing', started_at = now(), note = NULL
       WHERE id = $1 AND status = 'unknown'`,
      [id],
    );
  }

  /** Saves how a claimed request ended, also if it was given up on in the meantime. */
  async finish(
    tx: Tx,
    id: string,
    status: "done" | "failed" | "unknown",
    about: { note?: string | undefined; link?: Link | undefined; record?: string | undefined },
  ): Promise<void> {
    await tx.query(
      `UPDATE unchained.proposals SET status = $2, note = $3, link = $5,
         record = COALESCE(record, $4) WHERE id = $1 AND status IN ('executing', 'unknown')`,
      [
        ...[id, status, about.note ?? null, about.record ?? null],
        about.link ? JSON.stringify(about.link) : null,
      ],
    );
    await deleteFile(tx, id);
  }

  async reject(tx: Tx, id: string, by: Human, note: string): Promise<boolean> {
    const rows = await tx.query(
      `UPDATE unchained.proposals SET status = 'rejected', decided_by = $2, decided_by_id = $3,
         note = $4 WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, by.name, by.id, note],
    );
    if (rows.length) await deleteFile(tx, id);
    return rows.length > 0;
  }

  /** Closes requests of agents that expired, and those whose server stopped halfway. */
  async tidy(): Promise<void> {
    await this.db.write(async (tx) => {
      await this.withdrawEnded(tx, "true", []);
      await tx.query(
        `UPDATE unchained.proposals SET status = 'unknown', note = $1 WHERE id IN
           (SELECT id FROM unchained.proposals WHERE status = 'executing'
              AND COALESCE(started_at, created_at) < now() - interval '${LOST_AFTER}'
            FOR UPDATE SKIP LOCKED)`,
        [LOST],
      );
    });
  }

  /** Nothing happens in the database when an agent expires, so this finds them afterwards. */
  private async withdrawEnded(tx: Tx, where: string, params: string[]): Promise<void> {
    await tx.query(
      `UPDATE unchained.proposals SET status = 'withdrawn', note = $${params.length + 1}
       WHERE id IN (SELECT p.id FROM unchained.proposals p
         WHERE ${where} AND p.status = 'pending' AND p.agent_id = ${ENDED}
         FOR UPDATE OF p SKIP LOCKED)`,
      [...params, WITHDRAWN],
    );
  }
}
