import type { Row } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Proposal } from "../store/proposals.ts";
import type { Access } from "./access.ts";
import { hasRole } from "./access.ts";
import type { Human } from "./define.ts";
import type { Endpoints } from "./endpoints.ts";
import { AppError, notFound } from "./errors.ts";
import type { ChangeEndpoint } from "./extend.ts";
import { parseInput, parseReason } from "./input.ts";
import { rejectRequest } from "./requests.ts";
import { taken } from "./run.ts";
import { humanize } from "./schema.ts";

interface Loaded {
  p: Proposal;
  e: ChangeEndpoint;
  /** Whether someone with an approver role has to decide. */
  peer: boolean;
}

/** Waiting calls of change endpoints. They follow the same rules as requests about a record. */
export class EndpointRequests {
  constructor(
    private endpoints: Endpoints,
    private access: Access,
    private store: Store,
  ) {}

  private load(h: Human, p: Proposal): Loaded | null {
    const e = this.endpoints.find(p.record ?? "");
    if (!e?.change || !this.endpoints.canReadAll(h, e)) return null;
    // Without the input a condition can't be judged, so assume the stricter answer.
    const now = p.input ? this.endpoints.needsPeer(e, p.input) : !!e.change.approval;
    return { p, e, peer: p.peer || now };
  }

  private allowed(h: Human, { p, e, peer }: Loaded): boolean {
    if (p.status !== "pending" || this.access.isOwnRequest(h, p, peer)) return false;
    return hasRole(h, this.deciders(e, peer));
  }

  private deciders = (e: ChangeEndpoint, peer: boolean) =>
    this.access.deciders({ access: e.access, approval: e.change.approval }, peer);

  /** Masked fields have no role list of their own, so they are for who decides on the request. */
  private revealable(h: Human, x: Loaded): string[] {
    if (!this.allowed(h, x)) return [];
    return Object.keys(x.p.input ?? {}).filter((name) => x.e.masked?.includes(name));
  }

  /** The masked values of one request. Each look is logged. */
  async reveal(h: Human, p: Proposal): Promise<Row> {
    const x = this.load(h, p);
    if (!x) throw notFound();
    const names = this.revealable(h, x);
    if (!names.length) throw new AppError("forbidden", "You can't see the hidden values.");
    const { resource, action, id: proposal } = p;
    await this.store.audit.write({
      ...{ kind: "read", actor: auditActor(h), resource, record: p.record ?? "", action, proposal },
      detail: `Saw ${names.map(humanize).join(", ")} in a request`,
    });
    return Object.fromEntries(names.map((name) => [name, p.input?.[name]]));
  }

  canSee = (h: Human, p: Proposal): boolean => this.load(h, p) !== null;

  canDecide(h: Human, p: Proposal): boolean {
    const x = this.load(h, p);
    return !!x && this.allowed(h, x);
  }

  /** In the same shape as requests about records. */
  list(h: Human, proposals: Proposal[]) {
    return proposals.flatMap((p) => {
      const x = this.load(h, p);
      if (!x) return [];
      const canDecide = this.allowed(h, x);
      const own = [p.requester.id, p.decidedById].includes(h.id);
      if (!canDecide && !own && !this.access.isAuditor(h)) return [];
      const { roles: _, ...requester } = p.requester;
      const { e, peer } = x;
      return {
        ...p,
        // Says nothing useful to people, and is a digest of data they may not be able to see.
        version: null,
        requester,
        canReveal: this.revealable(h, x).length > 0,
        input: this.endpoints.mask(e, p.input ?? {}),
        readable: p.input !== null,
        current: {},
        links: { current: {}, input: {} },
        actionLabel: e.label,
        resourceLabel: "",
        creates: false,
        danger: !!e.change.danger,
        mfa: !!e.change.mfa,
        // Only known when it is approved: finding out means reading everything it is based on.
        stale: false,
        canDecide,
        needs: peer ? this.deciders(e, peer) : [],
      };
    });
  }

  async decide(h: Human, p: Proposal, approve: boolean, note?: string): Promise<void> {
    const found = this.load(h, p);
    if (!found) throw notFound();
    const { e, peer } = found;
    const name = p.record ?? "";
    const { resource, action, id: proposal } = p;
    const base = { actor: auditActor(h), resource, record: name, action, proposal };
    if (!this.allowed(h, found)) {
      if (this.allowed(h, { ...found, p: { ...p, status: "pending" } })) throw taken();
      const detail = "Tried to decide a request";
      await this.store.audit.write({ ...base, kind: "denied", detail });
      const own = h.id === p.requester.id;
      throw new AppError(
        "forbidden",
        own ? "Someone else has to approve your request." : "You can't decide this request.",
      );
    }
    if (approve) {
      this.access.requireMfa(h, { label: e.label, ...e.change });
      await this.approve(h, found);
    } else {
      await rejectRequest(this.store, h, p.id, { ...base, reason: parseReason(note) });
    }
    this.access.used(h, this.deciders(e, peer));
  }

  private async approve(h: Human, { p, e }: Loaded): Promise<void> {
    if (!p.input) {
      throw new AppError("conflict", "This request can no longer be read. Ask for it again.");
    }
    // Access may have been removed since the request was made, so check it again now.
    const actor = p.agent
      ? await this.store.agents.byId(p.agent.id)
      : await this.store.people.byId(p.requester.id);
    if (!actor || !this.endpoints.canCall(actor, e)) {
      throw new AppError("conflict", "The requester no longer has permission to do this.");
    }
    const input = parseInput(e, p.input);
    const about = { actor, name: p.record ?? "", input, reason: p.reason, basis: p.version };
    await this.endpoints.execute({ ...about, approval: { id: p.id, by: h } });
  }
}
