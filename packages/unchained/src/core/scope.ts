import type { Row } from "../db/types.ts";
import { boolean, date, decimal, moment } from "../db/values.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { OPERATORS_BY_KIND } from "./filters.ts";
import type { Column } from "./schema.ts";

export type ScopeValue = string | number | boolean;
/** What a column has to be. Several operators must all hold. */
export interface ScopeCondition {
  is?: ScopeValue;
  /** Anything but exactly this, also no value at all: not "north" lets "North" through. */
  not?: ScopeValue;
  in?: ScopeValue[];
  gt?: ScopeValue;
  gte?: ScopeValue;
  lt?: ScopeValue;
  lte?: ScopeValue;
  empty?: true;
  filled?: true;
}
/** By column. A plain value means exactly that value, and all of them must hold. */
export type ScopeRule = Record<string, ScopeValue | ScopeCondition>;
/** One rule, a list of which any is enough, or null for no records. */
export type Scope = ScopeRule | ScopeRule[] | null;

export type ScopeOperator = keyof ScopeCondition;
/** One condition, checked and with its values as text. */
export interface Limit {
  column: Column;
  op: ScopeOperator;
  values: string[];
}

/** No "contains": what counts as the same letter in another case differs between databases. */
const OPERATORS: ScopeOperator[] = ["is", "not", "in", "gt", "gte", "lt", "lte", "empty", "filled"];

/**
 * What this person is limited to: any one of these lists of conditions is enough, and an empty
 * list is every record. No lists means no records. Whatever can't be understood stops the request
 * or matches nothing. It never makes the scope wider.
 */
export function limitsOf(r: Resource, h: Human, now = new Date()): Limit[][] {
  if (!r.scope) return [[]];
  const given = r.scope(h, now);
  return [given].flat().flatMap((rule) => {
    const limits = rule && typeof rule === "object" ? ruleLimits(r, rule) : null;
    return limits ? [limits] : [];
  });
}

/** Null if the rule can't match anything, such as when a value in it is missing. */
function ruleLimits(r: Resource, rule: ScopeRule): Limit[] | null {
  const all: Limit[] = [];
  let possible = true;
  for (const [name, condition] of Object.entries(rule)) {
    const wrong = (why: string) => new Error(`Resource "${r.name}": scope of "${name}" ${why}`);
    const column = r.all.get(name);
    if (!column) throw new Error(`Resource "${r.name}": unknown column "${name}" in scope`);
    const parts =
      typeof condition === "object" && condition !== null
        ? Object.entries(condition)
        : [["is", condition] as const];
    // No conditions at all would be every record, which nobody writes this way on purpose.
    if (!parts.length) possible = false;
    for (const [key, raw] of parts) {
      const op = key as ScopeOperator;
      if (!OPERATORS.includes(op)) throw wrong(`has "${key}", which isn't possible`);
      if (op !== "is" && !Object.hasOwn(OPERATORS_BY_KIND[column.kind], op)) {
        throw wrong(`can't use "${op}", because it is ${column.type}`);
      }
      if (op === "empty" || op === "filled") {
        if (raw === true) all.push({ column, op, values: [] });
        else possible = false;
        continue;
      }
      if ((op === "in") !== Array.isArray(raw))
        throw wrong(`needs ${op === "in" ? "a list" : "one value"}`);
      const values = [raw].flat().filter((v) => v !== undefined && v !== null);
      if (!values.length) possible = false;
      else all.push({ column, op, values: values.map((v) => textOf(column, op, v, wrong)) });
    }
  }
  return possible ? all : null;
}

/** One way to write each value, so that every database reads the same. */
function textOf(c: Column, op: ScopeOperator, raw: unknown, wrong: (why: string) => Error): string {
  if (!["string", "number", "boolean"].includes(typeof raw)) throw wrong("needs a plain value");
  const text = String(raw);
  try {
    if (c.kind === "number") return decimal(text).text;
    if (c.kind === "boolean") return String(boolean(text));
    if (c.kind === "date") return date(text);
    if (c.kind === "datetime") return canonical(text);
  } catch {
    // Without the value, because this ends up in the log, and it can be about a person.
    throw wrong(`has a value that doesn't fit, because it is ${c.type}`);
  }
  // Where there is no such choice, everything would be something else.
  if (op === "not" && c.options && !c.options.includes(text)) {
    throw wrong("excludes something that isn't one of its choices");
  }
  return text;
}

function canonical(text: string): string {
  const { date, time, fraction } = moment(text);
  return `${date}T${time}${fraction && `.${fraction}`}Z`;
}

/** What new records get: values that the only rule leaves no choice about. */
export function fixedValues(limits: Limit[][]): Row {
  const [only, ...others] = limits;
  if (!only || others.length) return {};
  return Object.fromEntries(
    only
      .filter((l) => l.op === "is")
      .map(({ column: c, values: [v] }) => [c.name, c.kind === "boolean" ? v === "true" : v]),
  );
}

type Verdict = boolean | null;

/**
 * Whether values are inside a scope, as far as that is certain without asking the database: true,
 * false, or null. Only for early answers and for records that don't exist yet. What is saved is
 * always read back through the same SQL as every list.
 */
export function judge(limits: Limit[][], values: Row): Verdict {
  const rules = limits.map((rule) => every(rule.map((l) => holds(l, values))));
  // Any rule is enough, so the opposite has to hold for all of them.
  const none = every(rules.map(opposite));
  return opposite(none);
}
const opposite = (v: Verdict): Verdict => (v === null ? null : !v);
const every = (all: Verdict[]): Verdict =>
  all.includes(false) ? false : all.includes(null) ? null : true;

function holds({ column: c, op, values }: Limit, row: Row): Verdict {
  const raw = Object.hasOwn(row, c.name) ? row[c.name] : undefined;
  if (raw === undefined) return null;
  if (raw === null) return op === "not" || op === "empty";
  if (typeof raw === "object" && !(raw instanceof Date)) return null;
  const text = raw instanceof Date ? raw.toISOString() : String(raw);
  if (op === "empty" || op === "filled") {
    if (text !== "") return c.kind === "json" || c.kind === "list" ? null : op === "filled";
    return c.kind === "text" ? op === "empty" : null;
  }
  const against = values.map((v) => compare(c, text, v));
  if (op === "is" || op === "in") return opposite(every(against.map((x) => differs(x))));
  const [first = null] = against;
  if (op === "not") return differs(first);
  // Equality can be certain where the order isn't.
  if (first === null || first === "different") return null;
  const met = { gt: first > 0, gte: first >= 0, lt: first < 0, lte: first <= 0 };
  return met[op];
}

/** Negative, zero or positive, or only that it isn't the same. Null if even that isn't certain. */
type Order = number | "different" | null;
const differs = (x: Order): Verdict => (x === null ? null : x !== 0);

/**
 * Types whose text is equal only when it is the same, whatever their own collation says. The SQL of
 * every dialect sees to that. Others can write one value in several ways, or aren't known here.
 */
const EXACT = /^(text|citext|n?varchar|character varying|tinytext|mediumtext|longtext)\b/i;

function compare(c: Column, a: string, b: string): Order {
  try {
    if (isRounded(c, a)) return null;
  } catch {
    return null;
  }
  if (a === b) return 0;
  try {
    if (c.kind === "number") return /real|floa|doub/i.test(c.type) ? null : numbers(a, b);
    if (c.kind === "date") return date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : 0;
    if (c.kind === "datetime") return moments(a, b);
  } catch {
    return null;
  }
  if (c.kind === "boolean") return /^(true|false)$/.test(a) ? "different" : null;
  if (c.type === "uuid") return uuids(a, b);
  const choices = c.options?.includes(a) && c.options.includes(b);
  return choices || (c.kind === "text" && EXACT.test(c.type)) ? "different" : null;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuids = (a: string, b: string): Order => {
  if (!UUID.test(a) || !UUID.test(b)) return null;
  return a.toLowerCase() === b.toLowerCase() ? 0 : "different";
};

/** Whether the column can't keep all decimals. The rest could move a value across a limit. */
function isRounded(c: Column, text: string): boolean {
  if (c.scale === undefined) return false;
  const decimals = c.kind === "datetime" ? moment(text).fraction.length : decimal(text).scale;
  return decimals > c.scale;
}

function numbers(a: string, b: string): number {
  const [x, y] = [decimal(a), decimal(b)];
  const scale = Math.max(x.scale, y.scale);
  const whole = (d: { text: string; scale: number }) =>
    BigInt(d.text.replace(".", "") + "0".repeat(scale - d.scale));
  const difference = whole(x) - whole(y);
  return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

function moments(a: string, b: string): Order {
  // Without a zone, what it means is up to the column.
  if (!/(Z|[+-]\d\d:?(\d\d)?)$/i.test(a)) return null;
  const text = (v: string) => {
    const m = moment(v);
    return `${m.date} ${m.time} ${m.fraction.padEnd(9, "0")}`;
  };
  return text(a) < text(b) ? -1 : text(a) > text(b) ? 1 : 0;
}

/** Whether everything inside one scope is certainly inside the other. */
export const isWithin = (inner: Limit[][], outer: Limit[][]): boolean =>
  inner.length > 0 &&
  inner.every((rule) =>
    outer.some((wider) => wider.every((w) => rule.some((n) => isStricter(n, w)))),
  );

/** Whether meeting one condition means meeting the other for certain. */
function isStricter(n: Limit, w: Limit): boolean {
  const { column } = n;
  if (column !== w.column) return false;
  // Every value it allows has to be one that the other allows too.
  if (n.op === "is" || n.op === "in") {
    const allowed = w.op === "is" || w.op === "in" ? w.values : [];
    return n.values.every((v) => allowed.includes(v) || holds(w, { [column.name]: v }) === true);
  }
  const [a = "", b = ""] = [n.values[0], w.values[0]];
  if (n.op === w.op && a === b) return true;
  const upper = n.op.startsWith("l");
  const isBound = (l: Limit) => /^[gl]te?$/.test(l.op);
  if (!isBound(n) || !isBound(w) || upper !== w.op.startsWith("l")) return false;
  const order = compare(column, a, b);
  if (order === null || order === "different") return false;
  // At the same value, "from 10" lets 10 through and "more than 10" doesn't.
  if (order === 0) return w.op.endsWith("e") || !n.op.endsWith("e");
  return upper ? order < 0 : order > 0;
}
