import { likePattern, type Params } from "../dialect.ts";
import type { ColumnInfo, Kind } from "../inspect.ts";
import * as check from "../values.ts";
import { type Form, formOf, limits } from "./types.ts";

export const ident = (name: string) => `\`${name.replaceAll("`", "``")}\``;

/**
 * Compares byte by byte. Without it "open" equals "OPEN", and often "é" equals "e" and "a" equals
 * "a ". MySQL and MariaDB name this collation differently. Each skips the other's comment.
 */
const EXACTLY = "/*!80017 COLLATE utf8mb4_0900_bin *//*M!100601 COLLATE utf8mb4_nopad_bin */";
const bytewise = (text: string) => `CONVERT(${text} USING utf8mb4) ${EXACTLY}`;

/** The value as text, in the form people see and type. */
function shown(col: string, form: Form): string {
  if (form === "text") return col;
  if (form === "boolean") {
    return `CASE ${col} <> 0 WHEN TRUE THEN 'true' WHEN FALSE THEN 'false' END`;
  }
  if (form === "bytes") return `LOWER(HEX(${col}))`;
  if (form === "bit") return `CAST(CAST(${col} AS UNSIGNED) AS CHAR)`;
  return `CAST(${col} AS CHAR)`;
}
export const text = (col: string, c: ColumnInfo) => bytewise(shown(col, formOf(c)));

/** MySQL moves numbers that don't fit a cast to the nearest one that does, so check first. */
function whole(raw: string, type: string, params: Params): string {
  const n = params.add(check.integer(raw, ...limits(type)));
  // Without the inner cast MySQL reads the parameter as a signed number and cuts off large ones.
  return `CAST(CAST(${n} AS CHAR) AS ${/unsigned|^bit/.test(type) ? "UNSIGNED" : "SIGNED"})`;
}

function exactDecimal(raw: string, params: Params): string {
  const d = check.decimal(raw);
  if (d.scale > 30 || d.whole + d.scale > 65) throw check.wrongFormat();
  return `CAST(${params.add(d.text)} AS DECIMAL(65, ${d.scale}))`;
}

function moment(raw: string): string {
  const { date, time, fraction } = check.moment(raw);
  if (fraction.length > 6) throw check.wrongFormat();
  return `${date} ${time}${fraction && `.${fraction}`}`;
}

/** An expression of the column's own type. Everything MySQL would quietly change is refused. */
export function value(c: ColumnInfo, raw: string | null, params: Params): string {
  if (raw === null) return params.add(null);
  switch (formOf(c)) {
    case "integer":
      return whole(raw, c.type, params);
    case "bit":
      return whole(raw, "bit unsigned", params);
    case "decimal":
      return exactDecimal(raw, params);
    case "float": {
      const n = check.float(raw);
      const near = c.type.startsWith("float") ? Math.fround(n) : n;
      if (!Number.isFinite(near)) throw check.wrongFormat();
      return `CAST(${params.add(String(near))} AS DOUBLE)`;
    }
    case "boolean":
      return check.boolean(raw) ? "1" : "0";
    case "date":
      return `CAST(${params.add(check.date(raw))} AS DATE)`;
    case "datetime":
      return `CAST(${params.add(moment(raw))} AS DATETIME(6))`;
    case "bytes":
      return `UNHEX(${params.add(check.hex(raw))})`;
    default:
      // MySQL reads a number that isn't one of the choices as the position of a choice.
      if (c.options && !c.options.includes(raw)) throw check.wrongFormat();
      return params.add(raw);
  }
}

/** Equal to any of these. Text is first compared by the column's own rules, to use its index. */
export function among(col: string, c: ColumnInfo, raws: string[], params: Params): string {
  const form = formOf(c);
  const list = (bind: (raw: string) => string) => `(${raws.map(bind).join(", ")})`;
  if (form === "boolean") {
    return `(${col} <> 0) IN ${list((raw) => value(c, raw, params))}`;
  }
  if (form === "other" || form === "json") {
    return `${text(col, c)} IN ${list((raw) => params.add(raw))}`;
  }
  // FLOAT columns hold a rounded number that is only equal to the same number rounded alike.
  const left = form === "float" ? `CAST(${col} AS DOUBLE)` : form === "bit" ? `(${col} + 0)` : col;
  const first = `${left} IN ${list((raw) => value(c, raw, params))}`;
  if (form !== "text") return first;
  return `(${first} AND ${text(col, c)} IN ${list((raw) => params.add(raw))})`;
}

export const contains = (col: string, c: ColumnInfo, term: string, params: Params) =>
  `LOWER(CONVERT(${shown(col, formOf(c))} USING utf8mb4)) ${EXACTLY}
     LIKE LOWER(${params.add(likePattern(term))}) ESCAPE '!'`;

/** Zero dates, such as 0000-00-00, aren't dates. They count as empty. */
export function isEmpty(col: string, c: ColumnInfo): string {
  const form = formOf(c);
  if (form === "date" || form === "datetime") {
    return `(${col} IS NULL OR CAST(${col} AS CHAR) LIKE '%-00%')`;
  }
  return c.kind === "text" ? `(${col} IS NULL OR LENGTH(${col}) = 0)` : `${col} IS NULL`;
}

export function compare(
  col: string,
  c: ColumnInfo,
  operator: string,
  raw: string,
  params: Params,
): string {
  const left = formOf(c) === "float" ? `CAST(${col} AS DOUBLE)` : col;
  const found = `${left} ${operator} ${value(c, raw, params)}`;
  return c.kind === "number" ? found : `(${found} AND NOT ${isEmpty(col, c)})`;
}

/** How a column is selected. The client reads large, decimal and date values inexactly. */
export function selected(col: string, c: ColumnInfo): string {
  const form = formOf(c);
  const asIs = form === "text" || form === "float" || (form === "integer" && !isLarge(c));
  return asIs ? col : form === "boolean" ? `(${col} <> 0)` : shown(col, form);
}
const TYPES: Partial<Record<Kind, string>> = { number: "decimal", boolean: "tinyint(1)" };
/** MySQL converts as it compares, so only how the value is read and written out matters. */
export const computed = (sql: string, kind: Kind) => ({
  type: TYPES[kind] ?? kind,
  // On a line of its own, so a comment at the end can't hide the bracket.
  expression: `(${sql}\n)`,
});
const isLarge = (c: ColumnInfo) => c.type.startsWith("bigint");

/** FLOAT holds 0.1 as 0.10000000149011612. This is the shortest number that is held that way. */
function shortest(n: number): number {
  for (let digits = 1; digits < 9; digits++) {
    const short = Number(n.toPrecision(digits));
    if (Math.fround(short) === n) return short;
  }
  return n;
}

/** Turns what `selected` returned into the value the interface gets. */
export function decode(c: ColumnInfo, raw: unknown): unknown {
  if (raw == null) return null;
  switch (formOf(c)) {
    case "boolean":
      return Number(raw) === 1;
    case "integer":
      return isLarge(c) ? String(raw) : Number(raw);
    case "float":
      return c.type.startsWith("float") ? shortest(Number(raw)) : Number(raw);
    case "date":
      return /-00/.test(String(raw)) ? null : String(raw);
    case "datetime": {
      const at = String(raw);
      if (/-00/.test(at)) return null;
      const [seconds, fraction = ""] = at.replace(" ", "T").split(".");
      const part = fraction.replace(/0+$/, "");
      return `${seconds}${part && `.${part}`}+00:00`;
    }
    case "json":
      return JSON.parse(String(raw));
    default:
      return String(raw);
  }
}

/** One column's part of a row's digest. Null and empty differ, and so do any two values. */
export function digest(col: string, c: ColumnInfo): string {
  const form = formOf(c);
  const data =
    form === "float"
      ? `CAST(${col} AS DOUBLE)`
      : form === "bit" || c.type === "bit(1)"
        ? `${col} + 0`
        : col;
  const bytes = form === "json" ? `CAST(${col} AS CHAR)` : data;
  return `IF(${col} IS NULL, '-', SHA2(${bytes}, 256))`;
}
