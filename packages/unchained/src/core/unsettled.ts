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
import type { Rows } from "./rows.ts";
import type { Plan, ServiceCalls } from "./service-calls.ts";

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

/** Calls to other services without an outcome yet: who sees them, and who ends them. */
export class Unsettled {
  constructor(
    private app: App,
    private access: Access,
    private rows: Rows,
    private changes: Changes,
    private endpoints: Endpoints,
    private endpointChanges: EndpointChanges,
    private calls: ServiceCalls,
    private store: Store,
  ) {}

  async list(h: Human) {
    return (await this.load(h, await this.store.calls.list())).map((x) => {
      const { c, rule, title, where, input, canSettle } = x;
      const until = this.retryUntil(x);
      return {
        ...{ id: c.id, resource: c.resource, record: c.record, title, action: c.action },
        ...{ actionLabel: rule.label, resourceLabel: where, input, reason: c.reason },
        ...{ actor: c.actor, status: c.status, note: c.note, sentAt: c.sentAt },
        request: c.approval?.id ?? null,
        canSettle: canSettle && c.status === "unknown",
        /** The service did it. Trying again only saves the result. */
        answered: c.answered,
        canRetry: canSettle && c.status === "unknown" && !!until && until > Date.now(),
        retryUntil: until && Number.isFinite(until) ? new Date(until).toISOString() : null,
        mfa: rule.mfa,
      };
    });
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
    const until = this.retryUntil(x);
    if (!until || until < Date.now()) {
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

  private async find(h: Human, id: string): Promise<Loaded> {
    const [x] = await this.load(h, await this.store.calls.list({ id }));
    if (!x) throw notFound();
    if (!x.canSettle) throw new AppError("forbidden", "You can't settle this.");
    this.access.requireMfa(h, x.rule);
    return x;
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
    const found = await this.rows.guard(() =>
      r.conn.read((tx) => this.rows.findMany(tx, h, r, ids)),
    );
    const rows = new Map(found.map((row) => [keyOf(r, row), row]));
    return calls.flatMap((c) => {
      const a = Object.hasOwn(r.allActions, c.action) ? r.allActions[c.action] : undefined;
      const row = rows.get(c.record);
      if (!a || !row) return [];
      return {
        ...{ c, title: String(row[r.title] ?? c.record), where: r.label },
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
