import { Params } from "../db/dialect.ts";
import type { Access } from "./access.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { joinKey, keyOf } from "./keys.ts";
import { type Links, textOf } from "./links.ts";
import { lookup } from "./lookup.ts";
import { open, whereSql } from "./query.ts";
import { at, type Rows } from "./rows.ts";
import type { Column } from "./schema.ts";
import { plainTitle } from "./titles.ts";

export interface Found {
  resource: string;
  id: string;
  title: string;
  /** What was looked for is its key or the whole value of a column, not only a part. */
  exact: boolean;
  /** The column it was found by, if that isn't the title. */
  by?: { label: string; value: string };
}
export interface SearchAnswer {
  found: Found[];
  /** Names of resources whose database didn't answer. */
  failed: string[];
}

const EACH = 5;
/** One letter finds half of everything. Keys can be that short, so those are still looked up. */
const MIN_PART = 2;
const MAX_TERM = 200;

/** Finds records everywhere at once, for someone who has an email address or a number. */
export class Search {
  constructor(
    private access: Access,
    private rows: Rows,
    private links: Links,
  ) {}

  async all(h: Human, given: string): Promise<SearchAnswer> {
    const term = given.trim().slice(0, MAX_TERM);
    if (!term) return { found: [], failed: [] };
    const readable = this.access.readable(h);
    const answers = await Promise.allSettled(readable.map((r) => this.one(h, r, term)));
    return {
      found: answers.flatMap((a) => (a.status === "fulfilled" ? a.value : [])),
      // One slow or broken database shouldn't hide what the others found.
      failed: answers.flatMap((a, i) =>
        a.status === "rejected" ? (readable[i]?.label ?? []) : [],
      ),
    };
  }

  private async one(h: Human, r: Resource, term: string): Promise<Found[]> {
    const searched = (r.search ?? []).map((name) => open(r, name));
    // One part of a key of several columns, such as an order's number in its lines, says little.
    const key = r.keys.length === 1 ? r.keys : [];
    const columns = [...key, ...searched.filter((c) => c !== key[0])];
    const [parts, ...whole] = await Promise.all([
      term.length >= MIN_PART && searched.length ? this.containing(h, r, searched, term) : [],
      // Exact values have a query of their own: there may be many records that only contain it.
      ...columns.map((c) => this.equal(h, r, c, term)),
    ]);
    const byId = new Map<string, Found>();
    for (const found of [...whole.flat(), ...parts]) {
      if (!byId.has(found.id)) byId.set(found.id, found);
    }
    return this.named(h, r, [...byId.values()]);
  }

  /** A title can be made from several columns and links. Then it takes the whole record. */
  private async named(h: Human, r: Resource, found: Found[]): Promise<Found[]> {
    if (!found.length || plainTitle(r) !== null) return found;
    const rows = await this.rows.guard(() =>
      r.reader.read((tx) =>
        this.rows.findMany(
          tx,
          h,
          r,
          found.map((x) => x.id),
        ),
      ),
    );
    const names = await this.links.names(h, r, rows, "reader");
    const titles = new Map(rows.map((row, i) => [keyOf(r, row), names[i]]));
    return found.map((x) => ({ ...x, title: titles.get(x.id) ?? x.id }));
  }

  private async equal(h: Human, r: Resource, c: Column, term: string): Promise<Found[]> {
    if (!fits(c, term)) return [];
    // Written as it was given, and in lower case, as email addresses usually are.
    const title = plainTitle(r);
    const found = await lookup(this.rows, h, r, c, [term, term.toLowerCase()], "reader");
    return [...found.values()].flat().map((row) => ({
      ...{ resource: r.name, id: keyOf(r, row), exact: true },
      title: String((title && row[title]) ?? keyOf(r, row)),
      ...(c.name === title ? {} : { by: { label: c.label, value: String(row[c.name]) } }),
    }));
  }

  private async containing(
    h: Human,
    r: Resource,
    columns: Column[],
    term: string,
  ): Promise<Found[]> {
    const params = new Params(r.dialect);
    const where = whereSql(this.rows, h, r, { search: term }, params);
    if (where === null) return [];
    const title = plainTitle(r);
    // Any order will do for one that isn't a column, as long as it is always the same.
    const order = title === null ? [] : [r.dialect.order(at(r, title), "ASC")];
    const keys = r.keys.map((k, i) => `${textOf(r, k.name)} AS k${i}`);
    const values = columns.map((c, i) => `${textOf(r, c.name)} AS s${i}`);
    const rows = await this.rows.guard(() =>
      r.reader.read((tx) =>
        tx.query<Record<string, string | null>>(
          `SELECT ${title === null ? "NULL" : textOf(r, title)} AS title, ${[...keys, ...values].join(", ")}
           FROM ${r.tableSql} b WHERE ${where}
           ORDER BY ${[...order, ...r.keys.map((k) => at(r, k.name))].join(", ")} LIMIT ${EACH}`,
          params.values,
        ),
      ),
    );
    const part = term.toLowerCase();
    return rows.map((row) => {
      const values = columns.map((c, i) => ({ c, value: row[`s${i}`] ?? "" }));
      const hit = values.find((x) => x.value.toLowerCase().includes(part));
      const exact = values.some((x) => x.value.toLowerCase() === part);
      const id = joinKey(r.keys.map((_, i) => String(row[`k${i}`])));
      return {
        ...{ resource: r.name, id, title: row.title ?? id, exact },
        ...(hit && hit.c.name !== title ? { by: { label: hit.c.label, value: hit.value } } : {}),
      };
    });
  }
}

/** Keeps the database from refusing most of what people type, which would fill its log. */
function fits(c: Column, term: string): boolean {
  if (c.kind === "number") return /^\d{1,18}$/.test(term);
  if (c.type === "uuid") return /^[0-9a-f-]{32,36}$/i.test(term);
  return c.kind === "text";
}
