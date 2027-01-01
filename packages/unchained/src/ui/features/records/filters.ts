import {
  type Condition,
  type Filters,
  OPERATORS_BY_KIND,
  type Operator,
} from "../../../core/filters.ts";
import { parseRelative } from "../../../core/when.ts";
import { calendarDay, count, digits, moment, optionLabel, words } from "../../lib/format.ts";
import type { Column } from "../../lib/types.ts";

/** One chip: a single condition on a column. */
export interface FilterItem {
  column: string;
  op: Operator;
  value: string | string[] | true;
}
/** Titles of linked records, by resource and then by key. */
export type Titles = Record<string, Record<string, string>>;

export const needsNoValue = (op: Operator) => op === "empty" || op === "filled";

export const itemsOf = (filters: Filters): FilterItem[] =>
  Object.entries(filters).flatMap(([column, condition]) =>
    typeof condition === "string"
      ? [{ column, op: "is" as const, value: condition }]
      : Object.entries(condition).map(
          ([op, value]) => ({ column, op: op as Operator, value }) as FilterItem,
        ),
  );

/** One operator can be used once per column, so a later item replaces an earlier one. */
export function filtersOf(items: FilterItem[]): Filters {
  const filters: Record<string, Condition> = {};
  for (const { column, op, value } of items) {
    filters[column] = { ...filters[column], [op]: value };
  }
  return filters;
}

const same = (a: FilterItem) => (b: FilterItem) => a.column === b.column && a.op === b.op;

/** Adds a condition. With "instead of", it takes the place of the one being edited. */
export function withItem(items: FilterItem[], item: FilterItem, insteadOf?: FilterItem) {
  const at = insteadOf ? items.findIndex(same(insteadOf)) : items.findIndex(same(item));
  const rest = items.map((x, i) => (i === at ? item : x));
  const next = at < 0 ? [...items, item] : rest;
  return next.filter((x, i) => x === item || i === at || !same(item)(x));
}
export const withoutItem = (items: FilterItem[], item: FilterItem) =>
  items.filter((x) => !same(item)(x));

const KEY_OPERATORS: Operator[] = ["is", "not", "in", "empty", "filled"];
/** More than or less than makes no sense for the key of another record. */
export const operatorsOf = (c: Column) =>
  c.link ? c.operators.filter((o) => KEY_OPERATORS.includes(o.op)) : c.operators;

const NEAR: Record<string, string> = { "-1": "last", 0: "this", 1: "next" };
const LONG = { d: "day", w: "week", m: "month" };

/** "90 days ago" for today-90d, "the start of next week" for week+1w. Null for a real date. */
export function relativeDay(value: string): string | null {
  const r = parseRelative(value);
  if (!r) return null;
  const own = LONG[r.unit] === r.from;
  const start = (which = "this") => `the start of ${which} ${r.from}`;
  if (!r.by) return r.from === "today" ? "today" : start();
  if (own && NEAR[r.by]) return start(NEAR[r.by]);
  const much = count(Math.abs(r.by), LONG[r.unit]);
  if (r.from === "today") return r.by < 0 ? `${much} ago` : `${much} from now`;
  return `${much} ${r.by < 0 ? "before" : "after"} ${start()}`;
}

const or = new Intl.ListFormat(undefined, { type: "disjunction" });

function shown(c: Column | undefined, value: string, titles: Titles): string {
  if (c?.link) return titles[c.link]?.[value] ?? `#${value}`;
  switch (c?.kind) {
    case "enum":
      return optionLabel(c, value);
    case "boolean":
      return value === "true" ? "Yes" : "No";
    case "number":
      return digits(value);
    case "date":
      return relativeDay(value) ?? calendarDay(value);
    case "datetime":
      return relativeDay(value) ?? moment(value);
    default:
      return c?.options ? optionLabel(c, value) : `“${value}”`;
  }
}

/** For a column this person can't filter by, which an address may still mention. */
const verbOf = (op: Operator) => OPERATORS_BY_KIND.number[op] ?? OPERATORS_BY_KIND.text[op] ?? op;

/** The words on a chip: "Amount", "is more than 1,000". */
export function describe(item: FilterItem, columns: Column[], titles: Titles) {
  const c = columns.find((x) => x.name === item.column);
  const label = c?.label ?? words(item.column);
  const verb = c?.operators.find((o) => o.op === item.op)?.label ?? verbOf(item.op);
  if (item.value === true) return { label, value: verb };
  const values = [item.value].flat().map((v) => shown(c, v, titles));
  const is = item.op === "in" ? "is" : verb;
  return { label, value: `${is} ${or.format(values)}` };
}

/** Which linked records the filters mention, by resource, so their titles can be looked up. */
export function linkedKeys(items: FilterItem[], columns: Column[]): Record<string, string[]> {
  const keys: Record<string, Set<string>> = {};
  for (const item of items) {
    const link = columns.find((c) => c.name === item.column)?.link;
    if (!link || item.value === true) continue;
    keys[link] ??= new Set();
    for (const v of [item.value].flat()) keys[link].add(v);
  }
  return Object.fromEntries(Object.entries(keys).map(([r, set]) => [r, [...set].sort()]));
}
