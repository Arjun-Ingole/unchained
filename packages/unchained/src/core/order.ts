import type { Direction } from "../db/dialect.ts";
import type { Resource } from "./compile.ts";
import { open } from "./query.ts";
import { at } from "./rows.ts";
import type { Column } from "./schema.ts";

export interface Sorting {
  sort?: string;
  dir?: "asc" | "desc";
}
interface Page {
  limit: number;
  offset: number;
}

/** The column a list is sorted by: what was asked for, then the definition, then the key. */
export function sortOf(r: Resource, q: Sorting): { column: Column; direction: Direction } {
  const column = q.sort ? open(r, q.sort) : open(r, r.sort?.column ?? r.keys[0].name);
  const dir = q.sort ? q.dir : r.sort?.direction;
  return { column, direction: dir === "desc" ? "DESC" : "ASC" };
}

/**
 * Reads one page in order, with missing values last. The key decides between equal values, so
 * pages neither overlap nor skip a row.
 *
 * Databases keep missing values at one end of an index. Asking for them at the other end makes
 * them sort the whole table, so then they are read separately, after everything else. The key goes
 * in the same direction as the column, because an index can only be read one way at a time.
 *
 * `read` runs the query with these conditions added and returns the rows. `count` counts them.
 */
export async function inOrder<T>(
  r: Resource,
  { column, direction }: ReturnType<typeof sortOf>,
  { limit, offset }: Page,
  read: (conditions: string, orderAndPage: string) => Promise<T[]>,
  count: (conditions: string) => Promise<number>,
): Promise<T[]> {
  const col = at(r, column.name);
  const keys = r.keys.filter((k) => k !== column).map((k) => `${at(r, k.name)} ${direction}`);
  const page = (p: Page) => `LIMIT ${p.limit} OFFSET ${p.offset}`;
  const order = [`${col} ${direction}`, ...keys].join(", ");
  if (!column.nullable || r.dialect.nullsLast(direction)) {
    return read("", `ORDER BY ${order} ${page({ limit, offset })}`);
  }
  const filled = ` AND ${col} IS NOT NULL`;
  const rows = await read(filled, `ORDER BY ${order} ${page({ limit, offset })}`);
  if (rows.length === limit) return rows;
  // If this page started among the filled ones, the missing ones start right after them.
  const before = rows.length || !offset ? 0 : offset - (await count(filled));
  const rest = { limit: limit - rows.length, offset: before };
  // A key that may be missing, as in a view, leaves nothing to sort by.
  const byKey = keys.length ? `ORDER BY ${keys.join(", ")} ` : "";
  return [...rows, ...(await read(` AND ${col} IS NULL`, byKey + page(rest)))];
}
