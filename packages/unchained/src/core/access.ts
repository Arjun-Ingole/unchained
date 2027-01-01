import type { Row } from "../db/types.ts";
import type { Proposal } from "../store/proposals.ts";
import type { App, Column, Resource, Rule } from "./compile.ts";
import type { Actor, Human } from "./define.ts";
import { AppError, notFound } from "./errors.ts";

/** The person responsible: themselves, or the owner of the agent. */
export const human = (a: Actor): Human => (a.kind === "human" ? a : a.owner);
export const hasRole = (h: Human, roles: string[]) => roles.some((r) => h.roles.includes(r));

/** Every permission decision in the framework is made here. */
export class Access {
  constructor(private app: App) {}

  /** Told which role let someone do something, so access nobody uses can be found. */
  onUse: (h: Human, role: string) => void = () => {};
  /**
   * Call when a permission was really used, not when only checking it. If several of the person's
   * roles allow it, the one listed first in the definition gets the credit.
   */
  used(actor: Actor, roles: string[]): void {
    const h = human(actor);
    const role = roles.find((r) => h.roles.includes(r));
    if (role) this.onUse(h, role);
  }

  canRead(actor: Actor, r: Resource): boolean {
    return (
      hasRole(human(actor), r.read) && (actor.kind === "human" || actor.resources.includes(r.name))
    );
  }
  /** What the actor may start. For agents, starting always means proposing. */
  canAct(actor: Actor, r: Resource, a: Rule): boolean {
    return (
      this.canRead(actor, r) &&
      hasRole(human(actor), a.access) &&
      (actor.kind === "human" || (actor.canPropose && a.agents === "propose")) &&
      // An edit in which they may change nothing is none.
      (a !== r.allActions.edit || !!r.edit?.fields.some((f) => this.canFill(actor, r, a, f)))
    );
  }
  /** Whether a field of an action is for them. Only an edit can have some that aren't. */
  canFill(actor: Actor, r: Resource, a: Rule, field: string): boolean {
    const only = r.edit?.only ?? {};
    if (a !== r.allActions.edit || !Object.hasOwn(only, field)) return true;
    return hasRole(human(actor), only[field] ?? []);
  }
  /** The fields in this input that they may not fill in. */
  notTheirs = (actor: Actor, r: Resource, a: Rule, input: Row): string[] =>
    Object.keys(input).filter((field) => !this.canFill(actor, r, a, field));
  /** Exports leave the system, so they need their own role list and a person. */
  canExport(actor: Actor, r: Resource): boolean {
    return (
      actor.kind === "human" && this.canRead(actor, r) && hasRole(actor, r.export?.access ?? [])
    );
  }
  /** Only the right to use a file. What it may add or change is up to `create` and `edit`. */
  canImport(actor: Actor, r: Resource): boolean {
    return (
      actor.kind === "human" && this.canRead(actor, r) && hasRole(actor, r.import?.access ?? [])
    );
  }
  canSee(actor: Actor, r: Resource, c: Column): boolean {
    return !c.sensitive || (actor.kind === "human" && hasRole(actor, r.sensitive?.[c.name] ?? []));
  }
  /** The roles that decide on a request. `peer` means that it needs a second person. */
  deciders(rule: { access: string[]; approval?: { by: string[] } | undefined }, peer: boolean) {
    return peer && rule.approval ? rule.approval.by : rule.access;
  }
  /** Nobody decides on their own request, except on what their agent asked for them. */
  isOwnRequest(h: Human, p: Pick<Proposal, "requester" | "agent">, peer: boolean): boolean {
    return h.id === p.requester.id && (peer || !p.agent);
  }
  readable(actor: Actor): Resource[] {
    return [...this.app.resources.values()].filter((r) => this.canRead(actor, r));
  }
  resource(actor: Actor, name: string): Resource {
    const r = this.app.resources.get(name);
    // Same answer for "missing" and "no access", so names can't be probed.
    if (!r || !this.canRead(actor, r)) throw notFound();
    this.used(actor, r.read);
    return r;
  }
  /** Stops a person without two-factor sign-in from running or approving a protected action. */
  requireMfa(h: Human, a: Pick<Rule, "label" | "mfa">): void {
    if (a.mfa && !h.mfa) {
      throw new AppError("mfa_required", `"${a.label}" needs two-factor sign-in.`);
    }
  }
  isAuditor = (h: Human) => hasRole(h, this.app.auditors);
  /** They hold a role that may only be used with two-factor sign-in, by them or their agents. */
  needsMfa = (h: Human) => hasRole(h, this.app.requireMfa ?? []);
  isAdmin = (h: Human) => hasRole(h, this.app.admins ?? []);
}
