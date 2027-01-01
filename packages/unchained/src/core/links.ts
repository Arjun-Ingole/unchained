import { ident, type Row } from "../db/types.ts";
import type { Access } from "./access.ts";
import type { Resource } from "./compile.ts";
import type { Actor } from "./define.ts";
import { AppError } from "./errors.ts";
import type { Rows } from "./rows.ts";

export interface Linked {
  resource: string;
  id: string;
  title: string;
}
/** By column. A link is left out if the person may not see the record it points to. */
export type LinkMap = Record<string, Linked>;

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
  ): Promise<LinkMap[]> {
    const maps: LinkMap[] = rows.map(() => ({}));
    await Promise.all(
      [...r.linked].map(async ([col, target]) => {
        const keys = rows.map((row) => (row[col] == null ? null : String(row[col])));
        const ids = new Set(keys.filter((k) => k !== null));
        const titles = await this.titles(actor, target, [...ids], from);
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

  async titles(
    actor: Actor,
    target: Resource,
    ids: string[],
    from: "conn" | "reader" = "conn",
  ): Promise<Map<string, string>> {
    if (!ids.length || !this.access.canRead(actor, target)) return new Map();
    const params: unknown[] = [];
    const scope = this.rows.scope(actor, target, params);
    if (scope === null) return new Map();
    const key = `b.${ident(target.pk.name)}::text`;
    const found = await this.rows.guard(() =>
      target[from].read((tx) =>
        tx.query<{ id: string; title: string }>(
          `SELECT ${key} AS id, COALESCE(b.${ident(target.title)}::text, ${key}) AS title
           FROM ${target.tableSql} b
           WHERE ${scope} AND ${this.rows.among(target, ids, params)}`,
          params,
        ),
      ),
    );
    return new Map(found.map((t) => [t.id, t.title]));
  }

  /** Stops a change that points to a record the actor can't see, or that doesn't exist. */
  async check(actor: Actor, r: Resource, input: Row): Promise<void> {
    const [links = {}] = await this.of(actor, r, [input]);
    for (const col of r.linked.keys()) {
      if (input[col] == null || links[col]) continue;
      const label = r.all.get(col)?.label ?? col;
      throw new AppError("invalid", `${label}: not found, or you don't have access to it.`);
    }
  }
}
