import { Params } from "../db/dialect.ts";
import type { Tx } from "../db/types.ts";
import { type AuditEntry, auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import { type Aggregate, type AggregateQuery, aggregate } from "./aggregate.ts";
import type { Resource } from "./compile.ts";
import type { Actor, Human } from "./define.ts";
import { AppError } from "./errors.ts";
import { type ExportFile, type ExportFormat, MAX_EXPORT, toFile } from "./export.ts";
import { needsPeer, parseReason, startOf } from "./input.ts";
import { keyOf } from "./keys.ts";
import { type Links, linkKey, textOf } from "./links.ts";
import { inOrder, type Sorting, sortOf } from "./order.ts";
import { type Selection, whereSql } from "./query.ts";
import { canFollow, follow, type Way } from "./related.ts";
import { openValues, type Rows } from "./rows.ts";
import { plainTitle, titleOf, titleParts } from "./titles.ts";

export interface ListQuery extends Selection, Sorting {
  offset?: number;
  limit?: number;
}

const MAX_COUNT = 1000;
const MAX_CHOICES = 20;

/** Shown as "–", so there was nothing to see. */
const isBlank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && !v.length);

/** Reading records. Lists, counts, charts and exports may come from a replica. */
export class Records {
  constructor(
    private access: Access,
    private rows: Rows,
    private links: Links,
    private store: Store,
  ) {}

  async list(actor: Actor, name: string, q: ListQuery = {}) {
    const r = this.access.resource(actor, name);
    const limit = Math.min(100, Math.max(1, Math.trunc(q.limit ?? 50) || 50));
    const offset = Math.min(1_000_000, Math.max(0, Math.trunc(q.offset ?? 0) || 0));
    const found = await this.select(actor, r, q, limit + 1, offset);
    const rows = found.slice(0, limit);
    const links = await this.links.of(actor, r, rows, "reader");
    await this.logAgentRead(actor, r, q, `Listed ${rows.length} records`);
    return {
      rows: rows.map((row, i) => ({
        ...this.rows.view(actor, r, row, false),
        title: titleOf(r, row, links[i] ?? {}) ?? keyOf(r, row),
        links: links[i] ?? {},
      })),
      more: found.length > limit,
    };
  }

  private async select(actor: Actor, r: Resource, q: ListQuery, limit: number, offset = 0) {
    const params = new Params(r.dialect);
    const where = whereSql(this.rows, actor, r, q, params);
    const sort = sortOf(r, q);
    if (where === null) return [];
    return this.rows.guard(() =>
      r.reader.read((tx) =>
        inOrder(
          r,
          sort,
          { limit, offset },
          (more, tail) => this.rows.select(tx, r, `${where}${more} ${tail}`, params),
          (more) => this.rows.count(tx, r, where + more, params),
        ),
      ),
    );
  }

  /** Counts up to a limit, so a huge table costs no more than a small one. */
  async count(
    actor: Actor,
    name: string,
    q: Selection = {},
  ): Promise<{ count: number; more: boolean }> {
    const r = this.access.resource(actor, name);
    const params = new Params(r.dialect);
    const where = whereSql(this.rows, actor, r, q, params);
    if (where === null) return { count: 0, more: false };
    const n = await this.rows.guard(() =>
      r.reader.read((tx) => this.rows.count(tx, r, where, params, MAX_COUNT + 1)),
    );
    return { count: Math.min(n, MAX_COUNT), more: n > MAX_COUNT };
  }

  async aggregate(actor: Actor, name: string, q: AggregateQuery): Promise<Aggregate> {
    const r = this.access.resource(actor, name);
    const result = await aggregate(this.rows, actor, r, q);
    const target = q.groupBy ? r.linked.get(q.groupBy) : undefined;
    if (target) {
      const ids = result.rows.flatMap((row) => row.group ?? []);
      const titles = await this.links.titles(actor, target, ids, "reader");
      for (const row of result.rows) {
        const title = titles.get(row.group ?? "");
        if (title !== undefined) row.title = title;
      }
    }
    const what = [q.measure, q.column, q.groupBy && `by ${q.groupBy}`].filter(Boolean).join(" ");
    await this.logAgentRead(actor, r, q, `Summarized ${what}`);
    return result;
  }

  /** Keys and titles for choosing a linked record. Searches titles if nothing else is set up. */
  async choices(actor: Actor, name: string, search = "") {
    const r = this.access.resource(actor, name);
    const title = plainTitle(r);
    if (title === null) return this.composedChoices(actor, r, search);
    const searchable = { ...r, search: r.search?.length ? r.search : [title] };
    const params = new Params(r.dialect);
    const where = whereSql(this.rows, actor, searchable, { search }, params);
    if (where === null) return [];
    const key = textOf(r, linkKey(r).name);
    const read = (tx: Tx) => (more: string, tail: string) =>
      tx.query<{ id: string; title: string }>(
        `SELECT ${key} AS id, COALESCE(${textOf(r, title)}, ${key}) AS title
         FROM ${r.tableSql} b WHERE ${where}${more} ${tail}`,
        params.values,
      );
    const sort = sortOf(r, { sort: title, dir: "asc" });
    const found = await this.rows.guard(() =>
      r.reader.read((tx) =>
        inOrder(r, sort, { limit: MAX_CHOICES, offset: 0 }, read(tx), async () => 0),
      ),
    );
    await this.logAgentRead(actor, r, { search }, `Listed ${found.length} records`);
    return found.map(({ id, title }) => ({ id, title }));
  }

  /** The database can't search a title that is made here, so this looks in what it is made from. */
  private async composedChoices(actor: Actor, r: Resource, search: string) {
    const parts = titleParts(r).filter((name) => !r.linked.has(name));
    const usable = r.search?.length ? r.search : parts;
    const searchable = { ...r, search: usable.length ? usable : [linkKey(r).name] };
    const rows = await this.select(actor, searchable, { search }, MAX_CHOICES);
    const names = await this.links.names(actor, r, rows, "reader");
    await this.logAgentRead(actor, r, { search }, `Listed ${rows.length} records`);
    return rows.map((row, i) => ({ id: keyOf(r, row), title: names[i] ?? keyOf(r, row) }));
  }

  /** The selected records as a file. Sensitive columns stay masked, whoever asks. */
  async export(
    actor: Actor,
    name: string,
    q: Selection & Sorting,
    options: { format: ExportFormat; reason: unknown },
  ): Promise<ExportFile> {
    const r = this.access.resource(actor, name);
    const base = { actor: auditActor(actor), resource: name, action: "export" };
    if (!this.access.canExport(actor, r)) {
      await this.store.audit.write({ ...base, kind: "denied" });
      throw new AppError("forbidden", `You don't have permission to export ${r.label}.`);
    }
    if (actor.kind === "human") this.access.requireMfa(actor, { label: "Export", ...r.export });
    const reason = parseReason(options.reason);
    this.access.used(actor, r.export?.access ?? []);
    const found = await this.select(actor, r, q, MAX_EXPORT + 1);
    if (found.length > MAX_EXPORT) {
      const max = MAX_EXPORT.toLocaleString("en-US");
      throw new AppError("invalid", `An export can have ${max} records at most. Add a filter.`);
    }
    const records = found.map((row) => this.rows.view(actor, r, row, false));
    const columns = r.cols.map((c) => c.name);
    const file = toFile(name, options.format, columns, records);
    const { search, filters, sort, dir } = q;
    await this.store.audit.write({
      ...base,
      kind: "exported",
      reason,
      input: { format: options.format, search, filters, sort, dir },
      detail: `Exported ${file.rows} records as ${options.format.toUpperCase()}`,
    });
    return file;
  }

  async get(actor: Actor, name: string, id: string) {
    const r = this.access.resource(actor, name);
    const row = await this.rows.guard(() => r.conn.read((tx) => this.rows.find(tx, actor, r, id)));
    const [links = {}] = await this.links.of(actor, r, [row]);
    const view = this.rows.view(actor, r, row, true);
    const revealed = r.cols.filter(
      (c) => c.sensitive && this.access.canSee(actor, r, c) && !isBlank(view.values[c.name]),
    );
    for (const c of revealed) this.access.used(actor, r.sensitive?.[c.name] ?? []);
    if (actor.kind === "agent" || revealed.length) {
      await this.store.audit.write({
        kind: "read",
        actor: auditActor(actor),
        resource: name,
        // The key as the database writes it: " 1" and "01" also find record 1.
        record: keyOf(r, row),
        ...(revealed.length ? { detail: `Saw ${revealed.map((c) => c.label).join(", ")}` } : {}),
      });
    }
    const open = openValues(r, row);
    const actions = Object.entries(r.allActions)
      .filter(([, a]) => this.access.canAct(actor, r, a) && (a.available?.(row) ?? true))
      .map(([key, a]) => ({
        ...{ key, needsApproval: needsPeer(a, row, {}, true) },
        ...(a.start ? { start: startOf(r, a, open) } : {}),
      }));
    return { ...view, title: titleOf(r, row, links) ?? view.id, links, actions };
  }

  /** How to get each of the record's lists in `related`. Null for those this person can't get. */
  async related(actor: Human, name: string, id: string): Promise<(Way | null)[]> {
    const r = this.access.resource(actor, name);
    const row = await this.rows.guard(() => r.conn.read((tx) => this.rows.find(tx, actor, r, id)));
    return Promise.all(
      r.relations.map((x) =>
        canFollow(this.access, actor, x) ? follow(this.rows, actor, x, row, r) : null,
      ),
    );
  }

  async history(actor: Human, name: string, id: string): Promise<AuditEntry[]> {
    const r = this.access.resource(actor, name);
    // Throws unless the person may see this record.
    const row = await this.rows.guard(() => r.conn.read((tx) => this.rows.find(tx, actor, r, id)));
    const entries = await this.store.audit.list({
      ...{ resource: name, record: keyOf(r, row), limit: 50 },
    });
    const found = await this.findable(
      actor,
      entries.flatMap((e) => e.added ?? []),
    );
    return entries.map(({ added, ...e }) => {
      const open = added?.filter((x) => found.get(x.resource)?.has(x.record));
      return open?.length ? { ...e, added: open } : e;
    });
  }

  /** The keys of these records that someone can find, with one query per resource. */
  private async findable(actor: Human, all: { resource: string; record: string }[]) {
    const wanted = Map.groupBy(all, (x) => x.resource);
    const readable = this.access.readable(actor).filter((r) => wanted.has(r.name));
    const keys = await Promise.all(
      readable.map(async (r) => {
        const ids = [...new Set(wanted.get(r.name)?.map((x) => x.record))];
        const rows = await this.rows
          .guard(() => r.conn.read((tx) => this.rows.findMany(tx, actor, r, ids)))
          .catch((e) => {
            // The key has other columns now, or another type. Nobody can find the old ones.
            if (e instanceof AppError && e.code !== "unavailable") return [];
            throw e;
          });
        return [r.name, new Set(rows.map((row) => keyOf(r, row)))] as const;
      }),
    );
    return new Map(keys);
  }

  /** Filters on sensitive columns were refused by now, so what was asked for can be logged. */
  private async logAgentRead(actor: Actor, r: Resource, q: ListQuery, detail: string) {
    if (actor.kind !== "agent") return;
    const { search, filters, sort, dir, offset, limit } = q;
    const asked = { search: search || undefined, filters, sort, dir, offset, limit };
    await this.store.audit.write({
      kind: "read",
      actor: auditActor(actor),
      resource: r.name,
      ...(Object.values(asked).some((v) => v !== undefined) ? { input: asked } : {}),
      detail,
    });
  }
}
