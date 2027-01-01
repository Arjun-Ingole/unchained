import type { ColumnInfo, Kind } from "../inspect.ts";

/** Types that are read, written and compared in the same way. */
export type Form =
  "integer" | "decimal" | "float" | "boolean" | "date" | "datetime" | "json" | "bytes" | "text";

const FORMS: [RegExp, Form][] = [
  [/^bool/, "boolean"],
  [/^date$/, "date"],
  [/^(datetime|timestamp)/, "datetime"],
  [/^json$/, "json"],
  // From here on, SQLite's own rules for what a type name means.
  [/int/, "integer"],
  [/char|clob|text/, "text"],
  [/blob/, "bytes"],
  [/real|floa|doub/, "float"],
  [/^(decimal|numeric|number|money)/, "decimal"],
];

/** SQLite takes any word as a type. One that means nothing special is treated as text. */
export function formOf(c: Pick<ColumnInfo, "type"> & { kind?: Kind }): Form {
  const form = FORMS.find(([pattern]) => pattern.test(c.type))?.[1] ?? "text";
  const isDate = form === "date" || form === "datetime";
  // A date column that turned out to hold numbers.
  return isDate && c.kind === "number" ? "integer" : form;
}

/** `stores` is how a date column's first value is stored, if it has one. */
export function kindOf(type: string, stores?: string): Kind {
  const form = formOf({ type });
  if (form === "integer" || form === "decimal" || form === "float") return "number";
  if (form === "bytes") return "text";
  const isDate = form === "date" || form === "datetime";
  return isDate && (stores === "integer" || stores === "real") ? "number" : form;
}

/** Whether SQLite would turn text that looks like a number into one, as "007" into 7. */
export const makesNumbers = (type: string) => type !== "" && !/int|char|clob|text|blob/.test(type);

/** The numbers in varchar(40) or decimal(12,2). SQLite itself ignores them. */
export const sizes = (type: string): number[] =>
  /\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/.exec(type)?.slice(1).filter(Boolean).map(Number) ?? [];
