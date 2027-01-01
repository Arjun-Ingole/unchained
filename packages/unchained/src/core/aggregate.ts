import { Params } from "../db/dialect.ts";
import type { Resource } from "./compile.ts";
import type { Actor } from "./define.ts";
import { AppError } from "./errors.ts";
import { open, type Selection, whereSql } from "./query.ts";
import { at, type Rows } from "./rows.ts";

export const MEASURES = ["count", "sum", "avg", "min", "max"] as const;
export const INTERVALS = ["day", "week", "month"] as const;

export interface AggregateQuery extends Selection {
  measure: (typeof MEASURES)[number];
  /** The number column to measure. Not used for "count". */
  column?: string;
  groupBy?: string;
  /** Groups a date column by day, week (from Monday) or month, in UTC. */
  interval?: (typeof INTERVALS)[number];
}
export interface AggregateRow {
  /** The value shared by this group, or null. A date period is its first day: YYYY-MM-DD. */
  group: string | null;
  /** The linked record's title, when grouping by a link the person can read. */
  title?: string;
  /** Exact decimal text, because JSON numbers lose precision. Null when there is nothing. */
  value: string | null;
}
export interface Aggregate {
  rows: AggregateRow[];
  /** True when there were more groups than are returned. */
  more: boolean;
}

const MAX_GROUPS = 100;
/** Enough for a year of days. Keeps the most recent ones. */
const MAX_PERIODS = 400;

function measureSql(r: Resource, q: AggregateQuery): string {
  if (!MEASURES.includes(q.measure)) throw new AppError("invalid", "Unknown measure.");
  if (q.measure === "count") return "count(*)";
  const c = open(r, q.column ?? "");
  if (c.kind !== "number") throw new AppError("invalid", `"${c.label}" isn't a number.`);
  return r.dialect.measure(q.measure, at(r, c.name), c);
}

function groupSql(r: Resource, q: AggregateQuery): string {
  if (!q.groupBy) {
    if (q.interval) throw new AppError("invalid", "An interval needs a date column to group by.");
    return "NULL";
  }
  const c = open(r, q.groupBy);
  const col = at(r, c.name);
  const isDate = c.kind === "date" || c.kind === "datetime";
  if (c.kind === "json" || c.kind === "list")
    throw new AppError("invalid", `Can't group by "${c.label}".`);
  if (isDate !== !!q.interval || (q.interval && !INTERVALS.includes(q.interval))) {
    throw new AppError("invalid", "Group date columns, and only those, by day, week or month.");
  }
  return q.interval ? r.dialect.bucket(col, c, q.interval) : r.dialect.text(col, c);
}

/** Counts or measures records inside the actor's row scope. Sensitive columns are refused. */
export async function aggregate(
  rows: Rows,
  actor: Actor,
  r: Resource,
  q: AggregateQuery,
): Promise<Aggregate> {
  const value = measureSql(r, q);
  const group = groupSql(r, q);
  const params = new Params(r.dialect);
  const where = whereSql(rows, actor, r, q, params);
  if (where === null) {
    const nothing = { group: null, value: q.measure === "count" ? "0" : null };
    return { rows: q.groupBy ? [] : [nothing], more: false };
  }
  const max = q.interval ? MAX_PERIODS : MAX_GROUPS;
  const d = r.dialect;
  const order = q.interval ? d.order("g", "DESC") : `${d.order("v", "DESC")}, g`;
  const found = await rows.guard(() =>
    r.reader.read((tx) =>
      tx.query<{ g: string | null; value: string | null }>(
        `SELECT g, ${d.cast("v")} AS value FROM
           (SELECT ${group} AS g, ${value} AS v FROM ${r.tableSql} b WHERE ${where}
            ${q.groupBy ? "GROUP BY 1" : ""}) t
         ORDER BY ${order} LIMIT ${max + 1}`,
        params.values,
      ),
    ),
  );
  const c = q.measure === "count" ? undefined : open(r, q.column ?? "");
  const number = (v: string) => {
    const shown = c ? d.number(c, v) : v;
    return q.measure === "avg" ? shown.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : shown;
  };
  const kept = found.slice(0, max).map(({ g, value }) => ({
    group: g,
    value: value === null ? null : number(value),
  }));
  if (q.interval) kept.reverse();
  return { rows: kept, more: found.length > max };
}
