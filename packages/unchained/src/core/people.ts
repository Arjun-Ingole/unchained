import type { Tx } from "../db/types.ts";
import { type AuditEvent, auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Person } from "../store/people.ts";
import type { Access } from "./access.ts";
import type { App } from "./compile.ts";
import type { Human, Role } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { parseReason } from "./input.ts";

/** What admins do with people. Every change takes a reason and is saved with its audit entry. */
export class PeopleAdmin {
  constructor(
    private app: App,
    private access: Access,
    readonly roles: Set<Role>,
    private store: Store,
  ) {}

  async list(h: Human): Promise<{ people: Person[]; roles: Role[]; admins: Role[] }> {
    await this.allow(h, "see people");
    return {
      people: await this.store.people.everyone(),
      roles: [...this.roles],
      admins: this.app.admins ?? [],
    };
  }

  /** Roles people hold but haven't used for a while, to help remove what nobody needs. */
  async unused(h: Human, days: number) {
    await this.allow(h, "see unused access");
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new AppError("invalid", "Choose between 1 and 3650 days.");
    }
    return this.store.grants.unused(days);
  }

  /** Adds someone before their first sign-in. They are recognised by this email address. */
  async add(h: Human, p: { email: string; name: string; roles: Role[] }, why: unknown) {
    await this.allow(h, "add someone");
    const reason = parseReason(why);
    const roles = this.known(p.roles);
    return this.change(h, async (tx) => {
      const id = await this.store.people.add(tx, { ...p, roles });
      if (!id) throw new AppError("conflict", "Someone with this email is already here.");
      await this.log(tx, h, { id, name: p.name }, "person_added", reason, [[], roles]);
      return { id };
    });
  }

  /**
   * Replaces someone's standing roles. `current` is what the admin saw, so two admins can't undo
   * each other's work unnoticed. Taking a role away also ends any temporary grant of it.
   */
  async setRoles(h: Human, id: string, wanted: Role[], current: Role[], why: unknown) {
    await this.allow(h, "change someone's roles");
    const reason = parseReason(why);
    await this.edit(h, id, async (tx, p) => {
      const same = (a: Role[], b: Role[]) => [...a].sort().join("\n") === [...b].sort().join("\n");
      if (!same(p.roles, current)) {
        throw new AppError("conflict", "Their roles changed since you opened this. Look again.");
      }
      // A role that has left the definition may stay or be removed, but not be given again.
      const roles = this.known(wanted, p.roles);
      if (same(roles, p.roles)) throw new AppError("invalid", "Nothing would change.");
      const removed = p.roles.filter((r) => !roles.includes(r));
      const added = roles.filter((r) => !p.roles.includes(r));
      await this.store.people.setRoles(tx, id, roles, added);
      await this.store.grants.end(tx, id, { roles: removed });
      await this.keepAnAdmin(tx);
      await this.log(tx, h, p, "roles_changed", reason, [p.roles, roles]);
    });
  }

  async endTemporary(h: Human, id: string, grant: string, why: unknown) {
    await this.allow(h, "end someone's access");
    const reason = parseReason(why);
    await this.edit(h, id, async (tx, p) => {
      const [role] = await this.store.grants.end(tx, id, { id: grant });
      if (!role) throw notFound();
      await this.log(tx, h, p, "access_ended", reason, undefined, role);
    });
  }

  /** Takes effect on the next request: sessions end and their agents are revoked for good. */
  async deactivate(h: Human, id: string, why: unknown) {
    await this.allow(h, "deactivate someone");
    const reason = parseReason(why);
    await this.edit(h, id, async (tx, p) => {
      if (!p.active) throw new AppError("conflict", "They are already deactivated.");
      await this.store.people.activate(tx, id, false);
      await this.store.people.endAccess(tx, id);
      await this.store.accessRequests.cancelAll(tx, id, h.name);
      await this.keepAnAdmin(tx);
      await this.log(tx, h, p, "person_deactivated", reason);
    });
  }

  /** They get their standing roles back, but not their agents or temporary roles. */
  async reactivate(h: Human, id: string, why: unknown) {
    await this.allow(h, "reactivate someone");
    const reason = parseReason(why);
    await this.edit(h, id, async (tx, p) => {
      if (p.active) throw new AppError("conflict", "They are already active.");
      await this.store.people.activate(tx, id, true);
      await this.log(tx, h, p, "person_reactivated", reason);
    });
  }

  /** For someone who lost both their app and their recovery codes. They must sign in again. */
  async resetMfa(h: Human, id: string, why: unknown) {
    await this.allow(h, "reset someone's two-factor");
    const reason = parseReason(why);
    await this.edit(h, id, async (tx, p) => {
      if (!p.mfa) throw new AppError("conflict", "They don't use two-factor authentication.");
      await this.store.mfa.remove(tx, id);
      await this.store.agents.forgetMfa(tx, id);
      await this.store.sessions.endFor(tx, id);
      await this.log(tx, h, p, "mfa_reset", reason);
    });
  }

  /** Refuses anyone who isn't an admin, and keeps a record of the attempt. */
  private async allow(h: Human, what: string): Promise<void> {
    if (!this.access.isAdmin(h)) await this.refuse(h, what, "Only admins can manage people.");
    this.access.used(h, this.app.admins ?? []);
  }

  private async refuse(h: Human, what: string, message: string): Promise<never> {
    const detail = `Tried to ${what}`;
    await this.store.audit.write({ kind: "denied", actor: auditActor(h), detail });
    throw new AppError("forbidden", message);
  }

  private known(wanted: Role[], keep: Role[] = []): Role[] {
    const roles = [...new Set(wanted)];
    const unknown = roles.find((r) => !this.roles.has(r) && !keep.includes(r));
    if (unknown) throw new AppError("invalid", `There is no role "${unknown}".`);
    return roles;
  }

  /** Checks again under the lock: another admin may just have removed this one. */
  private change<T>(h: Human, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.store.people.change(async (tx) => {
      const now = await this.store.people.find(tx, h.id);
      if (!now || !this.access.isAdmin(now)) {
        throw new AppError("forbidden", "Only admins can manage people.");
      }
      return fn(tx);
    });
  }

  private async edit(h: Human, id: string, fn: (tx: Tx, p: Person) => Promise<void>) {
    if (id === h.id) {
      await this.refuse(h, "change their own access", "Another admin has to change your access.");
    }
    await this.change(h, async (tx) => {
      const [person] = await this.store.people.directory(tx, id);
      if (!person) throw notFound();
      await fn(tx, person);
    });
  }

  /** Temporary admins don't count: once their time is up, nobody could manage people. */
  private async keepAnAdmin(tx: Tx): Promise<void> {
    const people = await this.store.people.directory(tx);
    const admins = this.app.admins ?? [];
    if (!people.some((p) => p.active && p.roles.some((r) => admins.includes(r)))) {
      throw new AppError("conflict", "The last active admin can't be removed.");
    }
  }

  private log(
    tx: Tx,
    h: Human,
    subject: { id: string; name: string },
    kind: AuditEvent["kind"],
    reason: string,
    roles?: [from: Role[], to: Role[]],
    detail?: string,
  ) {
    return this.store.audit.append(tx, {
      kind,
      actor: auditActor(h),
      subject: { id: subject.id, name: subject.name },
      reason,
      ...(roles ? { changes: { roles: { from: roles[0], to: roles[1] } } } : {}),
      ...(detail ? { detail } : {}),
    });
  }
}
