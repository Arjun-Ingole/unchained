import { likePattern, type Params } from "../dialect.ts";
import type { ColumnInfo, Kind } from "../inspect.ts";

export const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A timestamp without a time zone counts as UTC, as in the other databases. */
const isZoneless = (c: ColumnInfo) => c.type === "timestamp without time zone";

/**
 * Text as the column's type. Cast directly, a timestamp would ignore the offset in the text.
 * A type has no length here: a cast to varchar(3) would silently cut values.
 */
const typed = (text: string, c: ColumnInfo) =>
  isZoneless(c) ? `(${text}::timestamptz AT TIME ZONE 'UTC')` : `${text}::${c.type}`;

/**
 * Values travel as text and Postgres converts them, so it is also what refuses a wrong format.
 */
export function value(c: ColumnInfo, text: string | null, params: Params): string {
  const given = `${params.add(text)}::text`;
  if (c.kind !== "list") return typed(given, c);
  // A missing list isn't the same as an empty one.
  return `CASE WHEN ${given} IS NOT NULL
    THEN ARRAY(SELECT jsonb_array_elements_text(${given}::jsonb))::${c.type} END`;
}

/** Equal to any of these. One parameter, however many there are. */
export const among = (col: string, c: ColumnInfo, texts: string[], params: Params) =>
  `${col} = ANY(ARRAY(SELECT ${typed("x", c)}
     FROM jsonb_array_elements_text(${params.add(JSON.stringify(texts))}::text::jsonb) x))`;

export const contains = (col: string, c: ColumnInfo, term: string, params: Params) =>
  c.kind === "list"
    ? `${col} @> ARRAY[${params.add(term)}::text]::${c.type}`
    : `${col}::text ILIKE ${params.add(likePattern(term))}::text ESCAPE '!'`;

export function isEmpty(col: string, c: ColumnInfo): string {
  if (c.kind === "list") return `COALESCE(cardinality(${col}), 0) = 0`;
  return c.kind === "text" ? `COALESCE(${col}::text, '') = ''` : `${col} IS NULL`;
}

/** How a column is selected. 64-bit and decimal numbers would lose precision as JSON numbers. */
export function selected(col: string, c: ColumnInfo): string {
  if (isZoneless(c)) return `${col} AT TIME ZONE 'UTC'`;
  const exact = /^(?:bigint|numeric)(\[\])?$/.exec(c.type);
  return exact ? `${col}::text${exact[1] ?? ""}` : col;
}

const TYPES: Partial<Record<Kind, string>> = {
  number: "numeric",
  datetime: "timestamp with time zone",
};
/** Cast, because a comparison with a parameter only works between the same types. */
export function computed(sql: string, kind: Kind) {
  const type = TYPES[kind] ?? kind;
  // On a line of its own, so a comment at the end can't hide the bracket.
  return { type, expression: `(${sql}\n)::${type}` };
}

/** Moments are written as they are in a record, because links and groups compare the two. */
export const text = (col: string, c: ColumnInfo) =>
  c.kind === "datetime" ? `(to_json(${selected(col, c)}) #>> '{}')` : `${col}::text`;
