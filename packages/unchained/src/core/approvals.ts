import type { Row } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Proposal } from "../store/proposals.ts";
import type { Access } from "./access.ts";
import type { Changes, Target } from "./changes.ts";
import { CREATE, type Resource } from "./compile.ts";
import type { Actor, Human, Reply } from "./define.ts";
import { ENDPOINT } from "./endpoint-changes.ts";
import type { EndpointRequests } from "./endpoint-requests.ts";
import { AppError, notFound } from "./errors.ts";
import { type ImportRequests, isImport } from "./import-requests.ts";
import { parseInput, parseReason } from "./input.ts";
import type { Loaded, RecordRequests } from "./record-requests.ts";
import { rejectRequest } from "./requests.ts";
import { taken } from "./run.ts";
import { humanize } from "./words.ts";

/** Enough for a screen. A page can be longer, because one read can find more. */
const PAGE = 50;
/** Stops looking after this many reads, so someone who can see few requests doesn't cause many. */
const MAX_READS = 10;

/** Requests that wait for a person: peer approvals, and everything agents propose. */
export class Approvals {
  constructor(
    private access: Access,
    private records: RecordRequests,
    private changes: Changes,
    private endpoints: EndpointRequests,
    private imports: ImportRequests,
    private store: Store,
  ) {}

  /** Everything this person may see that is still waiting. */
  async list(h: Human) {
    return this.views(h, await this.store.proposals.list());
  }

  /** What was decided, newest first. Pass `next` back as `after` for the following page. */
  async decided(h: Human, q: { after?: string | undefined; mine?: boolean } = {}) {
    const rows: Awaited<ReturnType<Approvals["views"]>> = [];
    let next = q.after ?? null;
    for (let i = 0; i < MAX_READS && rows.length < PAGE; i++) {
      const page = await this.store.proposals.decided({
        ...(next ? { after: next } : {}),
        ...(q.mine ? { requester: h.id } : {}),
      });
      rows.push(...(await this.views(h, page.rows)));
      next = page.next;
      if (!next) break;
    }
    return { rows, next };
  }

  async get(h: Human, id: string) {
    const [view] = await this.views(h, await this.store.proposals.list({ id }));
    if (!view) throw notFound();
    return view;
  }

  /** The hidden values of one request, for a person who may see them. Each look is logged. */
  async reveal(h: Human, id: string): Promise<Row> {
    const [p] = await this.store.proposals.list({ id });
    if (p?.resource === ENDPOINT) return this.endpoints.reveal(h, p);
    if (p && isImport(p)) return this.imports.reveal(h, p);
    const [x] = p ? await this.records.load(h, [p]) : [];
    if (!x || !this.records.isShown(h, x)) throw notFound();
    const names = this.records.revealable(h, x);
    if (!names.length) throw new AppError("forbidden", "You can't see the hidden values.");
    for (const name of names) this.access.used(h, x.r.sensitive?.[name] ?? []);
    await this.store.audit.write({
      kind: "read",
      actor: auditActor(h),
      resource: x.p.resource,
      ...(x.p.record === null ? {} : { record: x.p.record }),
      action: x.p.action,
      proposal: id,
      detail: `Saw ${names.map((n) => x.r.all.get(n)?.label ?? humanize(n)).join(", ")} in a request`,
    });
    return Object.fromEntries(names.map((name) => [name, x.p.input?.[name]]));
  }

  /** What a file that waits for approval would do, in parts. */
  async importRows(h: Human, id: string, offset: number) {
    const [p] = await this.store.proposals.list({ id });
    if (!p || !isImport(p)) throw notFound();
    return this.imports.rows(h, p, offset);
  }

  private async views(h: Human, all: Proposal[]) {
    const views = await this.records.views(
      h,
      all.filter((p) => p.resource !== ENDPOINT && !isImport(p)),
    );
    const custom = this.endpoints.list(
      h,
      all.filter((p) => p.resource === ENDPOINT),
    );
    const files = await this.imports.list(h, all.filter(isImport));
    const byId = new Map([...views, ...custom, ...files].map((v) => [v.id, v]));
    return all.flatMap((p) => byId.get(p.id) ?? []);
  }

  /** Whether this person could decide a request right now. */
  async decidable(h: Human, p: Proposal): Promise<boolean> {
    if (p.resource === ENDPOINT) return this.endpoints.canDecide(h, p);
    if (isImport(p)) return this.imports.canDecide(h, p);
    const [found] = await this.records.load(h, [p]);
    return !!found && this.records.canDecide(h, found);
  }

  /** Which of these requests are about something this person may see now. */
  async visible(h: Human, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const all = await this.store.proposals.list({ ids });
    const loaded = await this.records.load(
      h,
      all.filter((p) => !isImport(p)),
    );
    const custom = all.filter((p) => p.resource === ENDPOINT && this.endpoints.canSee(h, p));
    const imports = all.filter(isImport);
    const seen = await Promise.all(imports.map((p) => this.imports.canSee(h, p)));
    const files = imports.filter((_, i) => seen[i]);
    return new Set([...loaded.map((x) => x.p), ...custom, ...files].map((p) => p.id));
  }

  /** Returns what the action wants to tell, once an approved one is done. */
  async decide(h: Human, id: string, approve: boolean, note?: string): Promise<Reply | undefined> {
    const [proposal] = await this.store.proposals.list({ id });
    if (proposal?.resource === ENDPOINT) {
      await this.endpoints.decide(h, proposal, approve, note);
      return undefined;
    }
    if (proposal && isImport(proposal)) {
      await this.imports.decide(h, proposal, approve, note);
      return undefined;
    }
    const [found] = proposal ? await this.records.load(h, [proposal]) : [];
    if (!found) throw notFound();
    const { p, a, peer } = found;
    const base = {
      actor: auditActor(h),
      resource: p.resource,
      ...(p.record === null ? {} : { record: p.record }),
      action: p.action,
      proposal: id,
    };
    if (!this.records.canDecide(h, found)) {
      if (this.records.canDecide(h, { ...found, p: { ...p, status: "pending" } })) throw taken();
      const detail = "Tried to decide a request";
      await this.store.audit.write({ ...base, kind: "denied", detail });
      throw new AppError(
        "forbidden",
        h.id === p.requester.id
          ? "Someone else has to approve your request."
          : "You can't decide this request.",
      );
    }
    let reply: Reply | undefined;
    if (approve) {
      this.access.requireMfa(h, a);
      reply = await this.approve(h, found);
    } else {
      await rejectRequest(this.store, h, id, { ...base, reason: parseReason(note) });
    }
    this.access.used(h, this.access.deciders(a, peer));
    return reply;
  }

  private async approve(h: Human, { p, r, a }: Loaded): Promise<Reply | undefined> {
    if (!p.input) {
      throw new AppError("conflict", "This request can no longer be read. Ask for it again.");
    }
    // Access may have been removed since the request was made, so check it again now.
    const requester = p.agent
      ? await this.store.agents.byId(p.agent.id)
      : await this.store.people.byId(p.requester.id);
    if (!requester || !this.access.canAct(requester, r, a)) {
      throw new AppError("conflict", "The requester no longer has permission to do this.");
    }
    const input = parseInput(a, p.input);
    if (this.access.notTheirs(requester, r, a, input).length) {
      throw new AppError("conflict", "The requester no longer has permission to do this.");
    }
    const approval = { id: p.id, by: h };
    const change = { actor: requester, resource: r, input, reason: p.reason, approval };
    return (await this.changes.execute({ ...change, ...this.target(r, p) })).reply;
  }

  private target(r: Resource, p: Proposal): Target {
    if (p.action === CREATE) return { action: null };
    const action = r.allActions[p.action];
    if (!action || p.record === null || p.version === null) throw notFound();
    return { key: p.action, action, record: p.record, version: p.version };
  }

  /** An agent can follow its own requests and nothing else. */
  async ofAgent(actor: Actor) {
    if (actor.kind !== "agent") return [];
    return (await this.store.proposals.list({ agent: actor.id })).map((p) => ({
      id: p.id,
      resource: p.resource,
      record: p.record,
      action: p.action,
      status: p.status,
      // What an action tells people can hold something from a record that agents don't see.
      note: p.status === "done" ? null : p.note,
    }));
  }
}
