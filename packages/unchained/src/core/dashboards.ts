import { Params } from "../db/dialect.ts";
import type { Access } from "./access.ts";
import { hasRole, human } from "./access.ts";
import type { Aggregate } from "./aggregate.ts";
import { ShortCache } from "./cache.ts";
import type { App, Resource } from "./compile.ts";
import type { Actor } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import type { DashboardDef, Widget } from "./extend.ts";
import type { Filters } from "./filters.ts";
import type { LinkMap } from "./links.ts";
import { filtersSql, open } from "./query.ts";
import type { Records } from "./records.ts";
import type { RecordView } from "./rows.ts";

type About = {
  label: string;
  resource: string;
  /** What the widget is limited to, so the interface can link to the records behind it. */
  filters?: Filters;
};
/** One widget with its data, or a message when only this one couldn't be loaded. */
export type WidgetResult =
  | (About & { kind: "number"; measure: string; column?: string; value: string | null })
  | (About & { kind: "bar"; measure: string; column?: string; groupBy: string } & Aggregate)
  | (About & {
      kind: "line";
      measure: string;
      column?: string;
      groupBy: string;
      interval: "day" | "week" | "month";
    } & Aggregate)
  | (About & {
      kind: "table";
      columns: string[];
      rows: (RecordView & { links: LinkMap })[];
      more: boolean;
    })
  | (About & { kind: "error"; message: string });

export interface DashboardResult {
  name: string;
  label: string;
  description: string;
  /** When the data was read. It can be a few seconds old. */
  at: string;
  widgets: WidgetResult[];
}

const TTL = 15_000;
const MAX_CACHED = 500;
const MAX_ROWS = 50;

/** Dashboards only ask the same questions a person could ask a resource themselves. */
export class Dashboards {
  private defs: Map<string, DashboardDef>;
  private cache = new ShortCache(TTL, MAX_CACHED);

  constructor(
    private app: App,
    private access: Access,
    private records: Records,
  ) {
    this.defs = new Map(Object.entries(app.dashboards ?? {}));
    for (const [name, d] of this.defs) this.check(name, d);
  }

  /** Finds mistakes at startup instead of on someone's screen. */
  private check(name: string, d: DashboardDef) {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) {
      throw new Error(`Dashboard "${name}": names must be lower_snake_case`);
    }
    if (!d.read.length) throw new Error(`Dashboard "${name}" has no roles in read`);
    for (const w of d.widgets) {
      try {
        const r = this.app.resources.get(w.resource);
        if (!r) throw new Error(`unknown resource "${w.resource}"`);
        for (const col of columnsOf(w)) open(r, col);
        filtersSql(r, w.filters ?? {}, new Params(r.dialect));
        for (const col of (w.kind === "table" && w.columns) || []) {
          if (!r.cols.some((c) => c.name === col && !c.sensitive)) open(r, col);
        }
      } catch (e) {
        throw new Error(`Dashboard "${name}", widget "${w.label}": ${(e as Error).message}`);
      }
    }
  }

  /** The dashboards someone may open, leaving out those that would be empty for them. */
  list(actor: Actor) {
    return [...this.defs]
      .filter(([, d]) => hasRole(human(actor), d.read) && this.visible(actor, d).length)
      .map(([name, d]) => ({ name, label: d.label, description: d.description ?? "" }));
  }

  private visible(actor: Actor, d: DashboardDef): Widget[] {
    return d.widgets.filter((w) => {
      const r = this.app.resources.get(w.resource);
      return r && this.access.canRead(actor, r);
    });
  }

  async get(actor: Actor, name: string): Promise<DashboardResult> {
    const d = this.defs.get(name);
    if (!d || !hasRole(human(actor), d.read)) throw notFound();
    this.access.used(actor, d.read);
    const load = async (): Promise<DashboardResult> => ({
      name,
      label: d.label,
      description: d.description ?? "",
      at: new Date().toISOString(),
      widgets: await Promise.all(this.visible(actor, d).map((w) => this.load(actor, w))),
    });
    // Everything an agent reads is logged, so its answers always come from a real read.
    if (actor.kind === "agent") return load();
    // Everything that decides what someone sees is in the key, so a changed role applies at once.
    return this.cache.get(JSON.stringify([name, actor]), load);
  }

  private async load(actor: Actor, w: Widget): Promise<WidgetResult> {
    const about = {
      label: w.label,
      resource: w.resource,
      ...(w.filters ? { filters: w.filters } : {}),
    };
    try {
      if (w.kind === "table") return await this.table(actor, w, about);
      const { kind, measure, column } = w;
      const shared = { ...about, measure, ...(column ? { column } : {}) };
      const query = { measure, ...(column ? { column } : {}), filters: w.filters ?? {} };
      if (kind === "number") {
        const { rows } = await this.records.aggregate(actor, w.resource, query);
        return { ...shared, kind, value: rows[0]?.value ?? null };
      }
      if (kind === "bar") {
        const { groupBy } = w;
        const data = await this.records.aggregate(actor, w.resource, { ...query, groupBy });
        return { ...shared, kind, groupBy, ...data };
      }
      const { groupBy, interval } = w;
      const data = await this.records.aggregate(actor, w.resource, { ...query, groupBy, interval });
      return { ...shared, kind, groupBy, interval, ...data };
    } catch (e) {
      if (!(e instanceof AppError)) console.error(`[unchained] widget "${w.label}" failed:`, e);
      const message = e instanceof AppError ? e.message : "This couldn't be loaded.";
      return { ...about, kind: "error", message };
    }
  }

  private async table(actor: Actor, w: Widget & { kind: "table" }, about: About) {
    const r = this.app.resources.get(w.resource) as Resource;
    const columns = w.columns ?? r.cols.filter((c) => !c.sensitive).map((c) => c.name);
    const { rows, more } = await this.records.list(actor, w.resource, {
      filters: w.filters ?? {},
      limit: Math.min(MAX_ROWS, w.limit ?? 10),
      ...(w.sort ? { sort: w.sort, dir: w.dir ?? "asc" } : {}),
    });
    const trimmed = rows.map((row) => ({
      ...row,
      values: Object.fromEntries(columns.map((c) => [c, row.values[c]])),
    }));
    return { ...about, kind: "table" as const, columns, rows: trimmed, more };
  }
}

function columnsOf(w: Widget): string[] {
  const filtered = Object.keys(w.filters ?? {});
  if (w.kind === "table") return [...filtered, ...(w.sort ? [w.sort] : [])];
  const grouped = w.kind === "number" ? [] : [w.groupBy];
  return [...filtered, ...grouped, ...(w.column ? [w.column] : [])];
}
