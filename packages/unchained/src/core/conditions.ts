import { columnSql, type Params } from "../db/dialect.ts";
import { DatabaseError } from "../db/errors.ts";
import type { Resource } from "./compile.ts";
import { AppError } from "./errors.ts";
import type { Operator } from "./filters.ts";
import type { Column } from "./schema.ts";

/** Database errors caused by malformed values become a normal "invalid" answer. */
export function explained(e: unknown): unknown {
  if (!(e instanceof DatabaseError)) return e;
  switch (e.problem) {
    case "format":
      return new AppError("invalid", "One of the values has the wrong format.");
    case "timeout":
      return new AppError("unavailable", "The database took too long. Try again.");
    case "constraint":
      return new AppError("conflict", "The database rejected this change because of a constraint.");
    default:
      e.message = `Database error ${e.code}: ${e.message}`;
      return e;
  }
}

/** Builds a part of a statement. Some databases refuse a malformed value before it is sent. */
export function building<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw explained(e);
  }
}

/** A column of the resource's table, which every query calls `b`, or what it is computed from. */
export const at = (r: Resource, col: string) =>
  columnSql(r.dialect, r.cols.find((c) => c.name === col) ?? (r.all.get(col) as Column));

const COMPARE = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

/**
 * One condition on a column. Filters and row scopes both end up here, so a scope means the same
 * as the filter that people would use to see what it does. `values` are bound as parameters.
 */
export function conditionSql(
  r: Resource,
  c: Column,
  op: Operator,
  values: string[],
  params: Params,
): string {
  const d = r.dialect;
  const col = at(r, c.name);
  const [value = ""] = values;
  return building(() => {
    switch (op) {
      case "is":
        return d.equals(col, c, value, params);
      case "not":
        return `(${col} IS NULL OR NOT (${d.equals(col, c, value, params)}))`;
      case "in":
        return d.among(col, c, values, params);
      case "contains":
        return d.contains(col, c, value, params);
      case "empty":
        return d.isEmpty(col, c);
      case "filled":
        return `NOT (${d.isEmpty(col, c)})`;
      default:
        return d.compare(col, c, COMPARE[op], value, params);
    }
  });
}
