import { ALWAYS, likePattern, type Operator, type Params } from "../dialect.ts";
import type { ColumnInfo, Kind } from "../inspect.ts";
import * as check from "../values.ts";
import { formOf, makesNumbers, sizes } from "./types.ts";

export const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Numbers are stored in binary, which is only exact up to this many digits. */
const DIGITS = 15;
const INT64: [bigint, bigint] = [-(2n ** 63n), 2n ** 63n - 1n];

/**
 * A number as SQLite stores it. Columns with decimals hold whole numbers exactly up to 64 bits and
 * everything else as a floating point number, so more digits than that would be lost.
 */
function decimal(raw: string): bigint | number {
  const d = check.decimal(raw);
  if (!d.scale) return BigInt(check.integer(d.text, ...INT64));
  if (d.whole + d.scale > DIGITS) throw check.wrongFormat();
  return Number(d.text);
}

/** The form SQLite's CURRENT_TIMESTAMP uses, with a fraction only when there is one. */
function moment(raw: string): string {
  const { date, time, fraction } = check.moment(raw);
  return `${date} ${time}${fraction && `.${fraction.padEnd(3, "0")}`}`;
}

/** What to compare with. SQLite compares a number and the same number as text as different. */
function typed(c: ColumnInfo, raw: string): unknown {
  switch (formOf(c)) {
    case "integer":
      return BigInt(check.integer(raw, ...INT64));
    case "decimal":
      return decimal(raw);
    case "float":
      return check.float(raw);
    case "boolean":
      return check.boolean(raw) ? 1 : 0;
    case "date":
      return check.date(raw);
    case "datetime":
      return moment(raw);
    case "bytes":
      return Buffer.from(check.hex(raw), "hex");
    default:
      return raw;
  }
}

/** SQLite stores anything in any column, so what the column's type promises is checked here. */
export function value(c: ColumnInfo, raw: string | null, params: Params): string {
  if (raw === null) return params.add(null);
  const form = formOf(c);
  const [size, scale = 0] = sizes(c.type);
  if (form === "text") {
    if (size !== undefined && [...raw].length > size) throw check.wrongFormat();
    if (makesNumbers(c.type) && /\d/.test(raw) && Number.isFinite(Number(raw))) {
      const number = /^-?\d+$/.test(raw) ? String(BigInt.asIntN(64, BigInt(raw))) : "";
      if (number !== raw) throw check.wrongFormat();
    }
  }
  if (form === "decimal" && size !== undefined) {
    const d = check.decimal(raw);
    if (d.scale > scale || d.whole > size - scale) throw check.wrongFormat();
  }
  return params.add(typed(c, raw));
}

/** Text in a date column that starts like a date. SQLite also takes "now" and "12:00" for one. */
const DATE = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*";
const isDate = (col: string) =>
  `(typeof(${col}) = 'text' AND ${col} GLOB '${DATE}' AND date(${col}) IS NOT NULL)`;
const isDated = (c: ColumnInfo) => c.kind === "date" || c.kind === "datetime";

/**
 * Narrows a comparison down to about the right days, which an index can do: dates written as text
 * sort by day. A day's margin leaves room for values written in another time zone.
 */
function near(col: string, operator: Operator, date: string, params: Params): string {
  const day = (by: number) => new Date(Date.parse(date) + by * 86_400_000).toISOString();
  // Years outside 0 to 9999 are written differently.
  const edge = operator.startsWith(">") ? day(-1) : day(2);
  if (!/^\d{4}-/.test(edge)) return ALWAYS;
  return `${col} ${operator.startsWith(">") ? ">=" : "<"} ${params.add(edge.slice(0, 10))}`;
}

/** Every way the same moment is commonly written, so that looking one up can use an index. */
function spellings(raw: string): string[] {
  const { date, time, fraction } = check.moment(raw);
  const fractions = new Set([3, 6, 7].map((n) => `.${fraction.padEnd(n, "0")}`));
  fractions.add(fraction && `.${fraction}`);
  return ["", "Z", "+00:00"].flatMap((zone) =>
    [" ", "T"].flatMap((between) =>
      [...fractions].map((part) => `${date}${between}${time}${part}${zone}`),
    ),
  );
}

/** Equal to any of these, byte by byte, whatever the column's own collation says. */
export function among(col: string, c: ColumnInfo, raws: string[], params: Params): string {
  const form = formOf(c);
  const list = (values: unknown[]) => `(${values.map((v) => params.add(v)).join(", ")})`;
  switch (form) {
    case "boolean":
      return `(typeof(${col}) = 'integer' AND (${col} <> 0) IN ${list(raws.map((r) => typed(c, r)))})`;
    case "date":
      return `(${isDate(col)} AND substr(${col}, 1, 10) IN ${list(raws.map((r) => typed(c, r)))})`;
    case "datetime":
      return `${col} COLLATE BINARY IN ${list(raws.flatMap(spellings))}`;
    case "text":
    case "json":
      // The first part can use the column's index, or else keeps out bytes that spell the same.
      // The second is what decides.
      return `(${c.type && !makesNumbers(c.type) ? `${col} IN ${list(raws)}` : `typeof(${col}) <> 'blob'`} AND ${text(col, c)} IN ${list(raws)})`;
    default:
      return `${col} IN ${list(raws.map((r) => typed(c, r)))}`;
  }
}

export function compare(
  col: string,
  c: ColumnInfo,
  operator: Operator,
  raw: string,
  params: Params,
): string {
  if (isDated(c)) {
    const about = near(col, operator, check.moment(raw).date, params);
    if (c.kind === "date") {
      const day = params.add(typed(c, raw));
      return `(${about} AND ${isDate(col)} AND substr(${col}, 1, 10) ${operator} ${day})`;
    }
    const at = (x: string) => `strftime('%Y-%m-%d %H:%M:%f', ${x})`;
    const moment = at(params.add(typed(c, raw)));
    return `(${about} AND ${isDate(col)} AND ${at(col)} ${operator} ${moment})`;
  }
  // Text and bytes in a number column are larger than any number.
  return `(${col} ${operator} ${params.add(typed(c, raw))} AND typeof(${col}) IN ('integer', 'real'))`;
}

/** The value as the text people see, which only equals the same text. */
export function text(col: string, c: ColumnInfo): string {
  const form = formOf(c);
  const shown =
    form === "bytes"
      ? `lower(hex(${col}))`
      : form === "boolean"
        ? `CASE ${col} <> 0 WHEN 1 THEN 'true' WHEN 0 THEN 'false' END`
        : `CASE typeof(${col}) WHEN 'blob' THEN lower(hex(${col})) ELSE CAST(${col} AS TEXT) END`;
  return `${shown} COLLATE BINARY`;
}

export const contains = (col: string, c: ColumnInfo, term: string, params: Params) =>
  `${text(col, c)} LIKE ${params.add(likePattern(term))} ESCAPE '!'`;

/** What isn't a date in a date column counts as empty, because there is no way to show it. */
export const isEmpty = (col: string, c: ColumnInfo) =>
  isDated(c)
    ? `NOT ${isDate(col)}`
    : c.kind === "text"
      ? `(${col} IS NULL OR length(${text(col, c)}) = 0)`
      : `${col} IS NULL`;

/** SQLite converts as it compares, so only how the value is read and written out matters. */
export const computed = (sql: string, kind: Kind) => ({
  type: kind === "number" ? "decimal" : kind,
  // On a line of its own, so a comment at the end can't hide the bracket.
  expression: `(${sql}\n)`,
});

/** The date of a column that may hold something else. */
export const dateOf = (col: string) => `CASE WHEN ${isDate(col)} THEN ${col} END`;

/** Turns a stored value into the one the interface gets. Large whole numbers arrive as text. */
export function decode(c: ColumnInfo, raw: unknown): unknown {
  if (raw == null) return null;
  if (raw instanceof Uint8Array) return Buffer.from(raw).toString("hex");
  switch (formOf(c)) {
    case "integer":
      return /bigint|int8/.test(c.type) ? String(raw) : raw;
    case "decimal":
      return shownDecimal(raw, sizes(c.type)[1]);
    case "boolean":
      return typeof raw === "number" ? raw !== 0 : raw;
    case "date":
    case "datetime":
      return typeof raw === "string" ? dated(c, raw) : null;
    case "json":
      return typeof raw === "string" ? parsed(raw) : raw;
    case "float":
      return raw;
    default:
      return String(raw);
  }
}

/** With as many decimals as the column's type promises, as in 12.50. */
function shownDecimal(raw: unknown, scale = 0): string {
  const isFraction = typeof raw === "number" && !Number.isInteger(raw);
  const number = isFraction ? check.approximate(String(raw)) : String(raw);
  const parts = /^(-?\d+)(?:\.(\d+))?$/.exec(number);
  if (!parts || (!scale && !parts[2])) return number;
  return `${parts[1]}.${(parts[2] ?? "").padEnd(scale, "0")}`;
}

function dated(c: ColumnInfo, raw: string): string | null {
  try {
    const { date, time, fraction } = check.moment(raw);
    if (c.kind === "date") return raw.slice(0, 10);
    return `${date}T${time}${fraction && `.${fraction}`}+00:00`;
  } catch {
    return null;
  }
}

/** Nothing stops a JSON column from holding text that isn't JSON. */
function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
