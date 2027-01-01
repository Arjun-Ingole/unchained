import { Params } from "../db/dialect.ts";
import type { Row } from "../db/types.ts";
import type { Call } from "../store/calls.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import { hasRole } from "./access.ts";
import type { Changes } from "./changes.ts";
import type { App, Resource } from "./compile.ts";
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
  /** Whether they may run or approve this themselves, and so try it again. */
  holder: boolean;
  /** Whether they may say how it ended. */
  canSettle: boolean;
}

/** What an auditor or admin gets of a call they can't look into: enough to find it. */
interface Bare {
  c: Call;
  label: string;
  where: string;
  mfa: boolean;
  canSettle: boolean;
}

/** Who may run or approve something, and so find out how it ended. */
const rolesOf = (rule: { access: string[]; approval?: { by: string[] } | undefined }) => [
  ...rule.access,
  ...(rule.approval?.by ?? []),
];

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
    return (await this.visible(h, await this.store.calls.list())).map((x) => this.view(x));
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
        ...{ bare: true, canSettle: x.canSettle && open, canRetry: false, retryUntil: null },
      };
    }
    const { rule, title, where, input, holder, canSettle } = x;
    const until = this.retryUntil(x);
    return {
      ...{ ...same, title, actionLabel: rule.label, resourceLabel: where, mfa: rule.mfa },
      ...{ input, reason: c.reason, actor: c.actor, note: c.note },
      ...{ request: c.approval?.id ?? null, bare: false },
      canSettle: canSettle && open,
      canRetry: holder && open && !!until && until > Date.now(),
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
    if ("plan" in x && !x.holder) {
      throw new AppError("forbidden", "Only someone who may run this can try it again.");
    }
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
    const [x] = await this.visible(h, await this.store.calls.list({ id }));
    if (!x) throw notFound();
    if (!x.canSettle) {
      throw new AppError("forbidden", "Only someone who may run this can say how it ended.");
    }
    this.access.requireMfa(h, "plan" in x ? x.rule : x);
    return x;
  }

  /**
   * Auditors and admins get every call, those they can't look into with few details. Seeing one
   * gives no right to settle it: that stays with the people who may run it, for as long as any of
   * them can. Otherwise "it wasn't done" from someone else would let it be sent again.
   */
  private async visible(h: Human, calls: Call[]): Promise<(Loaded | Bare)[]> {
    const loaded = await this.load(h, calls);
    if (!this.access.isAuditor(h) && !this.access.isAdmin(h)) return loaded;
    const known = new Set(loaded.map((x) => x.c.id));
    const all = [...loaded, ...calls.filter((c) => !known.has(c.id)).map((c) => this.bare(c))];
    const waits = (x: Loaded | Bare) => !x.canSettle && x.c.status === "unknown";
    if (!all.some(waits)) return all;
    const people = await this.store.people.all();
    return Promise.all(
      all.map(async (x) =>
        // If it can't be found out, such as for a scope that is wrong, nobody else gets to settle.
        waits(x) && !(await this.hasHolder(x.c, people).catch(() => true))
          ? { ...x, canSettle: true }
          : x,
      ),
    );
  }

  /**
   * Whether anyone active could settle this as someone who may run it. Not if its action or
   * resource is gone, its record was deleted or is outside all their rows, or nobody has the role.
   */
  private async hasHolder(c: Call, people: Human[]): Promise<boolean> {
    if (c.resource === ENDPOINT) {
      return people.some((h) => this.ofEndpoints(h, [c]).some((x) => x.holder));
    }
    const r = this.app.resources.get(c.resource);
    const a = r && Object.hasOwn(r.allActions, c.action) ? r.allActions[c.action] : undefined;
    if (!r || !a) return false;
    const holders = people.filter((h) => this.access.canRead(h, r) && hasRole(h, rolesOf(a)));
    const asked = new Set<string>();
    for (const h of holders) {
      // People with the same scope see the same, so one of them is enough.
      const params = new Params(r.dialect);
      const scope = JSON.stringify([this.rows.scope(h, r, params), params.values]);
      if (asked.has(scope)) continue;
      asked.add(scope);
      const found = await this.records(h, r, [c.record]);
      if (found.some((row) => keyOf(r, row) === c.record)) return true;
    }
    return false;
  }

  private bare(c: Call): Bare {
    if (c.resource === ENDPOINT) {
      const e = this.endpoints.find(c.record);
      const label = e?.label ?? humanize(c.record);
      return { c, label, where: "", mfa: !!e?.change?.mfa, canSettle: false };
    }
    const r = this.app.resources.get(c.resource);
    const a = r && Object.hasOwn(r.allActions, c.action) ? r.allActions[c.action] : undefined;
    const label = a?.label ?? humanize(c.action);
    const where = r?.label ?? humanize(c.resource);
    return { c, label, where, mfa: !!a?.mfa, canSettle: false };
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

  /** The records with these keys that someone may see. */
  private async records(h: Human, r: Resource, ids: string[]): Promise<Row[]> {
    const find = (some: string[]) =>
      this.rows.guard(() => r.conn.read((tx) => this.rows.findMany(tx, h, r, some)));
    // After a change of the key's columns or type, an old key can't even be looked for.
    return find(ids).catch(async (e) => {
      if (!(e instanceof AppError) || e.code === "unavailable") throw e;
      if (ids.length === 1) return [];
      return (await Promise.all(ids.map((id) => this.records(h, r, [id])))).flat();
    });
  }

  private async ofRecords(h: Human, name: string, calls: Call[]): Promise<Loaded[]> {
    const r = this.app.resources.get(name);
    if (!r || !this.access.canRead(h, r)) return [];
    const found = await this.records(h, r, [...new Set(calls.map((c) => c.record))]);
    const rows = new Map(found.map((row) => [keyOf(r, row), row]));
    const titles = await this.links.names(h, r, found);
    const names = new Map(found.map((row, i) => [keyOf(r, row), titles[i]]));
    return calls.flatMap((c) => {
      const a = Object.hasOwn(r.allActions, c.action) ? r.allActions[c.action] : undefined;
      if (!a || !rows.has(c.record)) return [];
      const holder = hasRole(h, rolesOf(a));
      return {
        ...{ c, title: names.get(c.record) ?? c.record, where: r.label },
        rule: { label: a.label, mfa: !!a.mfa, access: a.access, approval: a.approval },
        input: maskInput(r, a, c.sent?.input ?? {}),
        plan: this.changes.plan(r, a),
        ...{ holder, canSettle: holder },
      };
    });
  }

  private ofEndpoints(h: Human, calls: Call[]): Loaded[] {
    return calls.flatMap((c) => {
      const e = this.endpoints.find(c.record);
      if (!e?.change || !this.endpoints.canReadAll(h, e)) return [];
      const { mfa, approval } = e.change;
      const holder = hasRole(h, rolesOf({ access: e.access, approval }));
      return {
        ...{ c, title: "", where: "" },
        rule: { label: e.label, mfa: !!mfa, access: e.access, approval },
        input: this.endpoints.mask(e, c.sent?.input ?? {}),
        plan: this.endpointChanges.plan(c.record, e as ChangeEndpoint),
        ...{ holder, canSettle: holder },
      };
    });
  }
}
export type UnsettledCall = Awaited<ReturnType<Unsettled["list"]>>[number];
