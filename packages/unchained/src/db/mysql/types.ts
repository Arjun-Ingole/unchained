import type { ColumnInfo, Kind } from "../inspect.ts";

/** Types that are read, written and compared in the same way. */
export type Form =
  | "integer"
  | "decimal"
  | "float"
  | "boolean"
  | "bit"
  | "date"
  | "datetime"
  | "json"
  | "bytes"
  | "text"
  /** Shown as text, but not stored as text: times, sets and addresses. */
  | "other";

const FORMS: [RegExp, Form][] = [
  // What MySQL calls BOOLEAN. There is no other way to tell one from a number.
  [/^(tinyint|bit)\(1\)$/, "boolean"],
  [/^(tinyint|smallint|mediumint|int|bigint|year)\b/, "integer"],
  [/^decimal/, "decimal"],
  [/^(float|double)/, "float"],
  [/^bit/, "bit"],
  [/^date$/, "date"],
  [/^(datetime|timestamp)/, "datetime"],
  [/^json$/, "json"],
  [/binary|blob|^(geom|point|linestring|polygon|multi|vector)/, "bytes"],
  [/char|text|^enum/, "text"],
];
export const formOf = (c: Pick<ColumnInfo, "type">): Form =>
  FORMS.find(([pattern]) => pattern.test(c.type))?.[1] ?? "other";

export function kindOf(type: string): Kind {
  if (type === "enum") return "enum";
  const form = formOf({ type });
  if (form === "integer" || form === "decimal" || form === "float" || form === "bit") {
    return "number";
  }
  return form === "bytes" || form === "other" ? "text" : form;
}

const BITS: Record<string, bigint> = { tinyint: 8n, smallint: 16n, mediumint: 24n, int: 32n };

/** The smallest and largest value a whole number column can hold. */
export function limits(type: string): [bigint, bigint] {
  const [name = "", unsigned] = type.split(" ");
  // MySQL reads the year 26 as 2026.
  if (name === "year") return [1901n, 2155n];
  const bits = BITS[name] ?? 64n;
  return unsigned ? [0n, 2n ** bits - 1n] : [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n];
}
