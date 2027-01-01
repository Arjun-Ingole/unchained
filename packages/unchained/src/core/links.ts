import { Params } from "../db/dialect.ts";
import type { Row } from "../db/types.ts";
import type { Access } from "./access.ts";
import type { Resource, Rule } from "./compile.ts";
import type { Actor } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { hasAnyKey, keyOf } from "./keys.ts";
import { open } from "./query.ts";
import { at, type Rows } from "./rows.ts";
import type { Column } from "./schema.ts";
import { plainTitle, titleLinks, titleOf } from "./titles.ts";
import { humanize } from "./words.ts";

export interface Linked {
  resource: string;
  id: string;
  title: string;
}
/** By column. A link is left out if the person may not see the record it points to. */
export type LinkMap = Record<string, Linked>;

/** The column that links to this resource hold. Nothing can link to a key of several columns. */
export function linkKey(r: Resource): Column {
  const [key, ...more] = r.keys;
  if (!key || more.length) throw notFound();
  return key;
}

/** A column as the text people see. */
export const textOf = (r: Resource, col: string) => r.dialect.text(at(r, col), open(r, col));

/** The input fields of an action that hold another resource's key, and where each one points. */
export const inputLinks = (r: Resource, a: Pick<Rule, "links">): Map<string, Resource> =>
  (a.links && r.inputLinks.get(a.links)) || r.linked;

/** Records that point to other records, possibly in another database. */
export class Links {
  constructor(
    private access: Access,
    private rows: Rows,
  ) {}

  /**
   * Finds the titles behind the link columns of these rows, with one query per column. Only
   * titles inside the actor's own permission and row scope are returned.
   */
  async of(
    actor: Actor,
    r: Resource,
    rows: Row[],
    from: "conn" | "reader" = "conn",
    linked = r.linked,
    within: Resource[] = [],
  ): Promise<LinkMap[]> {
    const maps: LinkMap[] = rows.map(() => ({}));
    await Promise.all(
      [...linked].map(async ([col, target]) => {
        const keys = rows.map((row) => (row[col] == null ? null : String(row[col])));
        const ids = new Set(keys.filter((k) => k !== null));
        const titles = await this.titles(actor, target, [...ids], from, within);
        for (const [i, id] of keys.entries()) {
          const title = id === null ? undefined : titles.get(id);
          const map = maps[i];
          if (map && id !== null && title !== undefined) {
            map[col] = { resource: target.name, id, title };
          }
        }
      }),
    );
    return maps;
  }

  /** What to call these records, for this person. Null if there is nothing to say. */
  async names(
    actor: Actor,
    r: Resource,
    rows: Row[],
    from: "conn" | "reader" = "conn",
    within: Resource[] = [],
  ): Promise<(string | null)[]> {
    const links = await this.of(actor, r, rows, from, titleLinks(r), [...within, r]);
    return rows.map((row, i) => titleOf(r, row, links[i] ?? {}));
  }

  /** `within` are the resources whose titles this is for, so two can't wait for each other. */
  async titles(
    actor: Actor,
    target: Resource,
    ids: string[],
    from: "conn" | "reader" = "conn",
    within: Resource[] = [],
  ): Promise<Map<string, string>> {
    if (!ids.length || !this.access.canRead(actor, target)) return new Map();
    const title = plainTitle(target);
    if (title === null) {
      if (within.includes(target)) return new Map();
      const rows = await this.rows.guard(() =>
        target[from].read((tx) => this.rows.findMany(tx, actor, target, ids)),
      );
      const names = await this.names(actor, target, rows, from, within);
      return new Map(rows.map((row, i) => [keyOf(target, row), names[i] ?? keyOf(target, row)]));
    }
    const params = new Params(target.dialect);
    const scope = this.rows.scope(actor, target, params);
    if (scope === null) return new Map();
    const key = textOf(target, linkKey(target).name);
    const found = await this.rows.guard(() =>
      target[from].read((tx) =>
        tx.query<{ id: string; title: string }>(
          `SELECT ${key} AS id, COALESCE(${textOf(target, title)}, ${key}) AS title
           FROM ${target.tableSql} b
           WHERE ${scope} AND ${hasAnyKey(target, ids, params)}`,
          params.values,
        ),
      ),
    );
    return new Map(found.map((t) => [t.id, t.title]));
  }

  /** Stops a change that points to a record the actor can't see, or that doesn't exist. */
  async check(actor: Actor, r: Resource, a: Partial<Rule>, input: Row): Promise<void> {
    const linked = inputLinks(r, a);
    const [links = {}] = await this.of(actor, r, [input], "conn", linked);
    for (const col of linked.keys()) {
      if (input[col] == null || links[col]) continue;
      const label = a.input?.shape[col]?.description ?? r.all.get(col)?.label ?? humanize(col);
      throw new AppError("invalid", `${label}: not found, or you don't have access to it.`);
    }
  }
}
