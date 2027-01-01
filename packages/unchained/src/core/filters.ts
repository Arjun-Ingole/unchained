import { AppError } from "./errors.ts";

/*
 * Filters, and how they look in an address. The UI shares this file, so it must not import
 * anything that only runs on the server.
 *
 *   f.status=open                      exactly this value
 *   f-gte.amount=100&f-lt.amount=500   an operator before the first dot, the column after it
 *   f-in.status=open&f-in.status=paid  repeat "in" for each value
 *   f-empty.note=                      no value needed
 *
 *   f-gte.seen_at=today-90d            a date that moves with the calendar, see when.ts
 *
 * Operators never contain a dot, so any column name can be used without escaping.
 */

const OPERATORS = [
  "is",
  "not",
  "in",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "empty",
  "filled",
] as const;
export type Operator = (typeof OPERATORS)[number];

/** What a column must satisfy. Several operators on one column must all hold. */
export type Condition = { [O in Operator]?: O extends "in" ? string[] : string | true };
/** By column. A plain value means exactly that value. */
export type Filters = Record<string, string | Condition>;

type Kind = "text" | "number" | "boolean" | "date" | "datetime" | "enum" | "json" | "list";

const NUMBER = { gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most" };
const EMPTY = { empty: "is empty", filled: "is not empty" };
const CHOICE = { is: "is", not: "is not", in: "is one of" };

/** The operators each kind of column has, with the words to show for them. */
export const OPERATORS_BY_KIND: Record<Kind, Partial<Record<Operator, string>>> = {
  text: { contains: "contains", ...CHOICE, ...EMPTY },
  number: { ...CHOICE, ...NUMBER, ...EMPTY },
  enum: { ...CHOICE, ...EMPTY },
  boolean: { is: "is", ...EMPTY },
  date: {
    is: "is",
    gt: "is after",
    gte: "is on or after",
    lt: "is before",
    lte: "is on or before",
    ...EMPTY,
  },
  // No "on or before": a day given without a time would leave out that day.
  datetime: { is: "is exactly", gte: "is on or after", lt: "is before", ...EMPTY },
  json: EMPTY,
  // An item that is exactly this.
  list: { contains: "includes", ...EMPTY },
};

export const isOperator = (s: string): s is Operator => OPERATORS.includes(s as Operator);

/** Reads the filters from an address. */
export function parseFilters(params: URLSearchParams): Filters {
  const found = new Map<string, Condition>();
  for (const [key, value] of params) {
    const dot = key.indexOf(".");
    const prefix = key.slice(0, Math.max(0, dot));
    if (prefix !== "f" && !prefix.startsWith("f-")) continue;
    const op = prefix === "f" ? "is" : prefix.slice(2);
    if (!isOperator(op)) throw new AppError("invalid", `Unknown filter "${op}".`);
    const column = key.slice(dot + 1);
    const condition = found.get(column) ?? {};
    found.set(column, condition);
    if (op === "in") condition.in = [...(condition.in ?? []), value];
    else condition[op] = op === "empty" || op === "filled" ? true : value;
  }
  return Object.fromEntries(found);
}

/** Writes filters as address parameters. The opposite of parseFilters(). */
export function filterParams(filters: Filters): [string, string][] {
  return Object.entries(filters).flatMap(([column, condition]) => {
    if (typeof condition === "string") return [[`f.${column}`, condition] as [string, string]];
    return Object.entries(condition).flatMap(([op, value]) => {
      const key = op === "is" ? `f.${column}` : `f-${op}.${column}`;
      const values = Array.isArray(value) ? value : [value === true ? "" : value];
      return values.map((v) => [key, v] as [string, string]);
    });
  });
}
