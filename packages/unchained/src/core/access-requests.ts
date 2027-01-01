import type { Tx } from "../db/types.ts";
import type { AccessRequest } from "../store/access-requests.ts";
import { type AuditEvent, auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import type { App } from "./compile.ts";
import type { Human, Role } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { parseReason } from "./input.ts";

const MAX_HOURS = 365 * 24;

const length = (hours: number | null) =>
  hours === null ? "until removed" : `for ${hours} ${hours === 1 ? "hour" : "hours"}`;

/** People asking for a role, and an admin deciding. Nobody decides on their own request. */
export class RoleRequests {
  constructor(
    private app: App,
    private access: Access,
    private roles: Set<Role>,
    private store: Store,
  ) {}

  /** Your own requests and temporary roles. Admins also see everyone else's requests. */
  async list(h: Human) {
    const admin = this.access.isAdmin(h);
    const [requests, mine] = await Promise.all([
      this.store.accessRequests.list(admin ? undefined : h.id),
      this.store.grants.ofPerson(h.id),
    ]);
    return {
      /** False when the app has no admins, so nobody could approve a request. */
      enabled: !!this.app.admins?.length,
      roles: [...this.roles].filter((r) => !h.roles.includes(r)),
      temporary: mine,
      requests: requests.map((r) => ({
        ...r,
        canDecide: admin && r.status === "pending" && r.person.id !== h.id,
        canCancel: r.status === "pending" && r.person.id === h.id,
      })),
    };
  }

  async create(h: Human, r: { role: Role; reason: unknown; hours?: number }) {
    if (!this.app.admins?.length) {
      throw new AppError("unavailable", "This app has no admins who could approve a request.");
    }
    if (!this.roles.has(r.role)) throw new AppError("invalid", `There is no role "${r.role}".`);
    const reason = parseReason(r.reason);
    const hours = r.hours ?? null;
    if (hours !== null && !(Number.isInteger(hours) && hours >= 1 && hours <= MAX_HOURS)) {
      throw new AppError("invalid", "Choose between 1 hour and 1 year.");
    }
    return this.store.people.change(async (tx) => {
      const now = await this.store.people.find(tx, h.id);
      if (!now) throw notFound();
      if (now.roles.includes(r.role)) throw new AppError("conflict", "You already have this role.");
      const id = await this.store.accessRequests.create(tx, {
        userId: h.id,
        role: r.role,
        reason,
        hours,
      });
      if (!id) throw new AppError("conflict", "You already asked for this role.");
      await this.store.audit.append(tx, {
        kind: "access_requested",
        actor: auditActor(h),
        reason,
        detail: `${r.role}, ${length(hours)}`,
      });
      return { id };
    });
  }

  async cancel(h: Human, id: string): Promise<void> {
    await this.store.people.change(async (tx) => {
      const r = await this.pending(tx, id, (found) => found.person.id === h.id);
      await this.store.accessRequests.close(tx, id, "cancelled", h.name, null);
      const detail = r.role;
      await this.store.audit.append(tx, { kind: "access_cancelled", actor: auditActor(h), detail });
    });
  }

  async decide(h: Human, id: string, approve: boolean, why: unknown): Promise<void> {
    if (!this.access.isAdmin(h)) {
      await this.refuse(h, "You can't decide access requests.");
    }
    const reason = parseReason(why);
    const own = await this.store.people.change(async (tx) => {
      const admin = await this.store.people.find(tx, h.id);
      if (!admin || !this.access.isAdmin(admin)) {
        throw new AppError("forbidden", "You can't decide access requests.");
      }
      const r = await this.pending(tx, id, () => true);
      if (r.person.id === h.id) return true;
      await this.store.accessRequests.close(
        tx,
        id,
        approve ? "approved" : "rejected",
        h.name,
        reason,
      );
      const until = approve ? await this.grant(tx, r) : null;
      await this.log(tx, h, r, approve ? "access_approved" : "access_rejected", reason, until);
      return false;
    });
    if (own) await this.refuse(h, "Another admin has to decide your request.");
    this.access.used(h, this.app.admins ?? []);
  }

  private async grant(tx: Tx, r: AccessRequest): Promise<string | null> {
    const [person] = await this.store.people.directory(tx, r.person.id);
    if (!person?.active) throw new AppError("conflict", "This person is no longer active.");
    if (!this.roles.has(r.role)) throw new AppError("conflict", "This role no longer exists.");
    if (person.roles.includes(r.role)) {
      throw new AppError("conflict", "They were given this role in the meantime.");
    }
    if (r.hours !== null) return this.store.grants.add(tx, person.id, r.role, r.hours);
    await this.store.people.setRoles(tx, person.id, [...person.roles, r.role], [r.role]);
    return null;
  }

  private async pending(tx: Tx, id: string, mine: (r: AccessRequest) => boolean) {
    const r = await this.store.accessRequests.find(tx, id);
    if (!r || !mine(r)) throw notFound();
    if (r.status !== "pending") throw new AppError("conflict", "This request is already closed.");
    return r;
  }

  private async refuse(h: Human, message: string): Promise<never> {
    const detail = "Tried to decide an access request";
    await this.store.audit.write({ kind: "denied", actor: auditActor(h), detail });
    throw new AppError("forbidden", message);
  }

  private log(
    tx: Tx,
    h: Human,
    r: AccessRequest,
    kind: AuditEvent["kind"],
    reason: string,
    until: string | null,
  ) {
    return this.store.audit.append(tx, {
      kind,
      actor: auditActor(h),
      subject: { id: r.person.id, name: r.person.name },
      reason,
      detail: `${r.role}, ${until ? `until ${until}` : length(r.hours)}`,
    });
  }
}
