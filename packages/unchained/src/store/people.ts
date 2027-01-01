import { randomUUID } from "node:crypto";
import type { Human, Role } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";
import type { AuditEvent, AuditLog } from "./audit.ts";
import { type Grants, ROLES_NOW, type TemporaryRole } from "./grants.ts";
import { withdrawRequests } from "./withdraw.ts";

export const peopleSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.users (
     id text PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL,
     roles text NOT NULL, active boolean NOT NULL DEFAULT true)`,
  `ALTER TABLE unchained.users
     ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS issuer text, ADD COLUMN IF NOT EXISTS subject text`,
  "CREATE UNIQUE INDEX IF NOT EXISTS users_identity ON unchained.users (issuer, subject)",
];

export interface UserRow {
  id: string;
  email: string;
  name: string;
  roles: string;
}
export const toHuman = (u: UserRow): Human => ({
  kind: "human",
  id: u.id,
  email: u.email,
  name: u.name,
  roles: JSON.parse(u.roles) as Role[],
});

/** What a sign-in provider says about someone, after every check has passed. */
export interface Identity {
  issuer: string;
  /** The provider's own ID for the account. Unlike an email address, it is never reused. */
  subject: string;
  email: string;
  name: string;
}
/** A person as admins see them. `roles` leaves out temporary ones, which are listed separately. */
export interface Person {
  id: string;
  email: string;
  name: string;
  active: boolean;
  roles: Role[];
  temporary: TemporaryRole[];
  mfa: boolean;
}

export class People {
  constructor(
    private db: Db,
    private grants: Grants,
    private audit: AuditLog,
  ) {}

  /**
   * Adds people from code, and keeps updating them from code until an admin adds them, changes
   * their roles or deactivates them in the app. From then on the app decides and this does nothing.
   */
  async upsert(u: { email: string; name: string; roles: Role[] }): Promise<void> {
    await this.change(async (tx) => {
      const [found] = await tx.query<UserRow & { managed: boolean }>(
        "SELECT id, email, name, roles, managed FROM unchained.users WHERE email = $1",
        [u.email.toLowerCase()],
      );
      if (!found) {
        const id = await this.add(tx, u, false);
        const changes = { roles: { from: [], to: u.roles } };
        if (id) await this.byCode(tx, "person_added", { id, name: u.name }, changes);
        return;
      }
      const before = JSON.parse(found.roles) as Role[];
      const same = before.length === u.roles.length && u.roles.every((r) => before.includes(r));
      if (found.managed || (same && found.name === u.name)) return;
      await tx.query("UPDATE unchained.users SET name = $2, roles = $3 WHERE id = $1", [
        found.id,
        u.name,
        JSON.stringify(u.roles),
      ]);
      const subject = { id: found.id, name: u.name };
      if (found.name !== u.name) {
        const changes = { name: { from: found.name, to: u.name } };
        await this.byCode(tx, "person_renamed", subject, changes);
      }
      if (same) return;
      const added = u.roles.filter((r) => !before.includes(r));
      await this.grants.started(tx, found.id, added);
      const changes = { roles: { from: before, to: u.roles } };
      await this.byCode(tx, "roles_changed", subject, changes);
    });
  }

  private byCode(
    tx: Tx,
    kind: AuditEvent["kind"],
    subject: { id: string; name: string },
    changes?: AuditEvent["changes"],
  ): Promise<unknown> {
    const actor = { kind: "app" as const, id: "app", name: "App code" };
    return this.audit.append(tx, { kind, actor, subject, ...(changes ? { changes } : {}) });
  }

  /**
   * Runs changes to people one at a time, so two admins can't remove each other at once. Waits for
   * every transaction that used hold(). See "Locks" in docs/ARCHITECTURE.md.
   */
  change<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.write(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(7283911)");
      return fn(tx);
    });
  }

  /** Keeps everyone's access as it is until this transaction ends. Many can hold it at once. */
  async hold(tx: Tx): Promise<void> {
    await tx.query("SELECT pg_advisory_xact_lock_shared(7283911)");
  }

  /** Returns null if the email is taken, also by someone who is deactivated. */
  async add(
    tx: Tx,
    u: { email: string; name: string; roles: Role[] },
    managed = true,
  ): Promise<string | null> {
    const id = randomUUID();
    const added = await tx.query(
      `INSERT INTO unchained.users (id, email, name, roles, managed)
       VALUES ($1, $2, $3, $4, $5::text::boolean) ON CONFLICT (email) DO NOTHING RETURNING id`,
      [id, u.email.toLowerCase(), u.name, JSON.stringify(u.roles), String(managed)],
    );
    if (!added.length) return null;
    await this.grants.started(tx, id, u.roles);
    return id;
  }

  async setRoles(tx: Tx, id: string, roles: Role[], added: Role[]): Promise<void> {
    await tx.query("UPDATE unchained.users SET roles = $2, managed = true WHERE id = $1", [
      id,
      JSON.stringify(roles),
    ]);
    await this.grants.started(tx, id, added);
  }

  /** Also forgets the linked sign-in account, so someone who got a new one can come back. */
  async activate(tx: Tx, id: string, active: boolean): Promise<void> {
    await tx.query(
      `UPDATE unchained.users SET active = $2::text::boolean, managed = true,
         issuer = NULL, subject = NULL WHERE id = $1`,
      [id, String(active)],
    );
  }

  /**
   * Switches someone off or on from code, for example to follow your HR system. As in the app,
   * switching off ends their sessions, agents and temporary roles for good.
   */
  async setActive(email: string, active: boolean): Promise<void> {
    await this.change(async (tx) => {
      const [found] = await tx.query<{ id: string; name: string }>(
        `UPDATE unchained.users SET active = $2::text::boolean
         WHERE email = $1 AND active <> $2::text::boolean RETURNING id, name`,
        [email.toLowerCase(), String(active)],
      );
      if (!found) return;
      if (!active) await this.endAccess(tx, found.id);
      await this.byCode(tx, active ? "person_reactivated" : "person_deactivated", found);
    });
  }

  /** Part of deactivating someone. */
  async endAccess(tx: Tx, id: string): Promise<void> {
    await tx.query("DELETE FROM unchained.sessions WHERE user_id = $1", [id]);
    // Before the agents, so an agent made from a code at this very moment is caught below.
    await tx.query("DELETE FROM unchained.oauth_codes WHERE user_id = $1 AND used_at IS NULL", [
      id,
    ]);
    const agents = await tx.query<{ id: string }>(
      `UPDATE unchained.agents SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL
       RETURNING id`,
      [id],
    );
    for (const a of agents) await withdrawRequests(tx, a.id);
    await this.grants.end(tx, id);
  }

  /**
   * Finds who signed in. The first time, a person is matched by email and linked to the account.
   * After that only the account counts, so an email address given to someone else opens nothing.
   */
  signIn(
    who: Identity,
    join: Role[] | null,
  ): Promise<
    | { human: Human; joined: boolean }
    | { refused: "not added" | "deactivated" | "linked to another account" }
  > {
    return this.change(async (tx) => {
      const find = async (where: string, params: string[]) => {
        const [u] = await tx.query<
          UserRow & { active: boolean; issuer: string | null; subject: string | null }
        >(
          `SELECT u.id, u.email, u.name, u.active, u.issuer, u.subject, ${ROLES_NOW}
           FROM unchained.users u WHERE ${where}`,
          params,
        );
        return u;
      };
      const linked = await find("u.issuer = $1 AND u.subject = $2", [who.issuer, who.subject]);
      const u = linked ?? (await find("u.email = $1", [who.email.toLowerCase()]));
      if (!u) {
        const id = join && (await this.add(tx, { ...who, roles: join }));
        if (!id) return { refused: "not added" };
        await this.link(tx, id, who);
        return { human: toHuman({ ...who, id, roles: JSON.stringify(join) }), joined: true };
      }
      if (!u.active) return { refused: "deactivated" };
      // A link to a different provider is replaced: it only changes when the app's settings do.
      if (!linked && u.issuer === who.issuer) return { refused: "linked to another account" };
      if (!linked) await this.link(tx, u.id, who);
      return { human: toHuman(u), joined: false };
    });
  }

  private link(tx: Tx, id: string, who: Identity) {
    return tx.query("UPDATE unchained.users SET issuer = $2, subject = $3 WHERE id = $1", [
      id,
      who.issuer,
      who.subject,
    ]);
  }

  private async one(tx: Tx, column: "id" | "email", value: string): Promise<Human | null> {
    const [u] = await tx.query<UserRow>(
      `SELECT u.id, u.email, u.name, ${ROLES_NOW}
       FROM unchained.users u WHERE u.${column} = $1 AND u.active`,
      [value],
    );
    return u ? toHuman(u) : null;
  }

  /** An active person with every role they hold right now. */
  find = (tx: Tx, id: string) => this.one(tx, "id", id);

  byId = (id: string) => this.db.read((tx) => this.find(tx, id));

  byEmail = (email: string) => this.db.read((tx) => this.one(tx, "email", email.toLowerCase()));

  async all(): Promise<Human[]> {
    const rows = await this.db.read((tx) =>
      tx.query<UserRow>(
        `SELECT u.id, u.email, u.name, ${ROLES_NOW}
         FROM unchained.users u WHERE u.active ORDER BY u.name`,
      ),
    );
    return rows.map(toHuman);
  }

  /** Everyone, including deactivated people. Pass an id for one person. */
  async directory(tx: Tx, id?: string): Promise<Person[]> {
    const rows = await tx.query<UserRow & { active: boolean; mfa: boolean }>(
      `SELECT u.id, u.email, u.name, u.roles, u.active,
         EXISTS (SELECT 1 FROM unchained.mfa m WHERE m.user_id = u.id AND m.secret IS NOT NULL) AS mfa
       FROM unchained.users u WHERE $1::text IS NULL OR u.id = $1
       ORDER BY u.active DESC, u.name, u.email`,
      [id ?? null],
    );
    const temporary = await this.grants.current(tx, id);
    return rows.map(({ roles, ...u }) => ({
      ...u,
      roles: JSON.parse(roles) as Role[],
      temporary: temporary.get(u.id) ?? [],
    }));
  }

  everyone = () => this.db.read((tx) => this.directory(tx));
}
