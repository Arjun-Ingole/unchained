import type { Row } from "../db/types.ts";
import type { Call } from "../store/calls.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import { hasRole } from "./access.ts";
import type { Changes } from "./changes.ts";
import type { App } from "./compile.ts";
import type { Human, Reply } from "./define.ts";
import { ENDPOINT, type EndpointChanges } from "./endpoint-changes.ts";
import type { Endpoints } from "./endpoints.ts";
import { AppError, notFound } from "./errors.ts";
import type { ChangeEndpoint } from "./extend.ts";
import { maskInput, parseReason } from "./input.ts";
import { keyOf } from "./keys.ts";
import type { Links } from "./links.ts";
import type { Rows } from "./rows.ts";
import type { Plan, ServiceCalls } from "./service-calls.ts";
import { humanize } from "./words.ts";

/** A call together with what it is about, for one person. */
interface Loaded {
  c: Call;
  rule: { label: string; mfa: boolean; access: string[]; approval?: { by: string[] } | undefined };
  title: string;
  where: string;
  /** The input with everything sensitive masked. */
  input: Row;
  plan: Plan<unknown>;
  /** Whether they may try again and say how it ended. */
  canSettle: boolean;
}

/** What an auditor or admin gets of a call they can't look into: enough to find it, and to end it. */
interface Bare {
  c: Call;
  label: string;
  where: string;
  mfa: boolean;
}

/** Calls to other services without an outcome yet: who sees them, and who ends them. */
export class Unsettled {
  constructor(
    private app: App,
    private access: Access,
    private rows: Rows,
    private links: Links,
    private changes: Changes,
    private endpoints: Endpoints,
    private endpointChanges: EndpointChanges,
    private calls: ServiceCalls,
    private store: Store,
  ) {}

  async list(h: Human) {
    const calls = await this.store.calls.list();
    const loaded = await this.load(h, calls);
    return [
      ...loaded.map((x) => this.view(x)),
      ...this.others(h, calls, loaded).map((x) => this.view(x)),
    ];
  }

  private view(x: Loaded | Bare) {
    const { c } = x;
    const open = c.status === "unknown";
    const same = {
      ...{ id: c.id, resource: c.resource, record: c.record, action: c.action },
      ...{ status: c.status, sentAt: c.sentAt },
      /** The service did it. Trying again only saves the result. */
      answered: c.answered,
    };
    if (!("plan" in x)) {
      return {
        ...{ ...same, title: c.record, actionLabel: x.label, resourceLabel: x.where, mfa: x.mfa },
        ...{ input: {}, reason: null, actor: null, note: null, request: null },
        ...{ bare: true, canSettle: open, canRetry: false, retryUntil: null },
      };
    }
    const { rule, title, where, input, canSettle } = x;
    const until = this.retryUntil(x);
    return {
      ...{ ...same, title, actionLabel: rule.label, resourceLabel: where, mfa: rule.mfa },
      ...{ input, reason: c.reason, actor: c.actor, note: c.note },
      ...{ request: c.approval?.id ?? null, bare: false },
      canSettle: canSettle && open,
      canRetry: canSettle && open && !!until && until > Date.now(),
      retryUntil: until && Number.isFinite(until) ? new Date(until).toISOString() : null,
    };
  }

  /** Null if it can't be tried again at all, and Infinity if the service answered already. */
  private retryUntil({ c, plan }: Loaded): number | null {
    if (!c.sent || !c.sentAt) return null;
    if (c.answered) return Number.POSITIVE_INFINITY;
    return plan.retryHours ? Date.parse(c.sentAt) + plan.retryHours * 3_600_000 : null;
  }

  /** Sends the same again with the same key, or only saves the answer if there is one. */
  async retry(h: Human, id: string): Promise<Reply | undefined> {
    const x = await this.find(h, id);
    const until = "plan" in x ? this.retryUntil(x) : null;
    if (!("plan" in x) || !until || until < Date.now()) {
      throw new AppError(
        "conflict",
        "Trying this again could do it twice. Check the other service, then say how it ended.",
      );
    }
    const result = await this.calls.retry(h, x.c, x.plan);
    return x.c.resource === ENDPOINT ? undefined : (result as { reply?: Reply }).reply;
  }

  /** Records how it ended, for someone who checked in the other service. */
  async settle(h: Human, id: string, body: { done: boolean; reason: unknown }): Promise<void> {
    const { c } = await this.find(h, id);
    const reason = parseReason(body.reason);
    if (c.answered && !body.done) {
      throw new AppError("conflict", "The other service confirmed that it was done.");
    }
    await this.calls.settle(h, c, body.done, reason);
  }

  private async find(h: Human, id: string): Promise<Loaded | Bare> {
    const calls = await this.store.calls.list({ id });
    const loaded = await this.load(h, calls);
    const x = loaded[0] ?? this.others(h, calls, loaded)[0];
    if (!x) throw notFound();
    if ("plan" in x && !x.canSettle) throw new AppError("forbidden", "You can't settle this.");
    this.access.requireMfa(h, "plan" in x ? x.rule : x);
    return x;
  }

  /**
   * The calls that someone can't look into, for auditors and admins. A record can be deleted or
   * moved and an action removed while a call is open, and then nobody else might see it at all.
   */
  private others(h: Human, calls: Call[], loaded: Loaded[]): Bare[] {
    if (!this.access.isAuditor(h) && !this.access.isAdmin(h)) return [];
    const known = new Set(loaded.map((x) => x.c.id));
    return calls.filter((c) => !known.has(c.id)).map((c) => this.bare(c));
  }

  private bare(c: Call): Bare {
    if (c.resource === ENDPOINT) {
      const e = this.endpoints.find(c.record);
      return { c, label: e?.label ?? humanize(c.record), where: "", mfa: !!e?.change?.mfa };
    }
    const r = this.app.resources.get(c.resource);
    const a = r && Object.hasOwn(r.allActions, c.action) ? r.allActions[c.action] : undefined;
    const label = a?.label ?? humanize(c.action);
    return { c, label, where: r?.label ?? humanize(c.resource), mfa: !!a?.mfa };
  }

  /** Leaves out what the person may not see: like its request, and only for records they can. */
  private async load(h: Human, calls: Call[]): Promise<Loaded[]> {
    const groups = await Promise.all(
      [...Map.groupBy(calls, (c) => c.resource)].map(([name, group]) =>
        name === ENDPOINT ? this.ofEndpoints(h, group) : this.ofRecords(h, name, group),
      ),
    );
    const mine = (c: Call) => [c.actor.id, c.actor.ownerId].includes(h.id);
    return groups.flat().filter((x) => x.canSettle || mine(x.c) || this.access.isAuditor(h));
  }

  private async ofRecords(h: Human, name: string, calls: Call[]): Promise<Loaded[]> {
    const r = this.app.resources.get(name);
    if (!r || !this.access.canRead(h, r)) return [];
    const ids = [...new Set(calls.map((c) => c.record))];
    const find = (some: string[]) =>
      this.rows.guard(() => r.conn.read((tx) => this.rows.findMany(tx, h, r, some)));
    // After a change of the key's columns or type, an old key can't even be looked for.
    const found = await find(ids).catch(async (e) => {
      if (!(e instanceof AppError) || e.code === "unavailable") throw e;
      const each = await Promise.allSettled(ids.map((id) => find([id])));
      return each.flatMap((x) => (x.status === "fulfilled" ? x.value : []));
    });
    const rows = new Map(found.map((row) => [keyOf(r, row), row]));
    const titles = await this.links.names(h, r, found);
    const names = new Map(found.map((row, i) => [keyOf(r, row), titles[i]]));
    return calls.flatMap((c) => {
      const a = Object.hasOwn(r.allActions, c.action) ? r.allActions[c.action] : undefined;
      const row = rows.get(c.record);
      if (!a || !row) return [];
      return {
        ...{ c, title: names.get(c.record) ?? c.record, where: r.label },
        rule: { label: a.label, mfa: !!a.mfa, access: a.access, approval: a.approval },
        input: maskInput(r, a, c.sent?.input ?? {}),
        plan: this.changes.plan(r, a),
        canSettle: hasRole(h, [...a.access, ...(a.approval?.by ?? [])]),
      };
    });
  }

  private ofEndpoints(h: Human, calls: Call[]): Loaded[] {
    return calls.flatMap((c) => {
      const e = this.endpoints.find(c.record);
      if (!e?.change || !this.endpoints.canReadAll(h, e)) return [];
      const { mfa, approval } = e.change;
      return {
        ...{ c, title: "", where: "" },
        rule: { label: e.label, mfa: !!mfa, access: e.access, approval },
        input: this.endpoints.mask(e, c.sent?.input ?? {}),
        plan: this.endpointChanges.plan(c.record, e as ChangeEndpoint),
        canSettle: hasRole(h, [...e.access, ...(approval?.by ?? [])]),
      };
    });
  }
}
export type UnsettledCall = Awaited<ReturnType<Unsettled["list"]>>[number];
