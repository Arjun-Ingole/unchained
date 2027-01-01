import { likePattern, type Params } from "../dialect.ts";
import type { ColumnInfo } from "../inspect.ts";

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
export const value = (c: ColumnInfo, text: string | null, params: Params) =>
  typed(`${params.add(text)}::text`, c);

/** Equal to any of these. One parameter, however many there are. */
export const among = (col: string, c: ColumnInfo, texts: string[], params: Params) =>
  `${col} = ANY(ARRAY(SELECT ${typed("x", c)}
     FROM jsonb_array_elements_text(${params.add(JSON.stringify(texts))}::text::jsonb) x))`;

export const contains = (col: string, _: ColumnInfo, term: string, params: Params) =>
  `${col}::text ILIKE ${params.add(likePattern(term))}::text ESCAPE '!'`;

export const isEmpty = (col: string, c: ColumnInfo) =>
  c.kind === "text" ? `COALESCE(${col}::text, '') = ''` : `${col} IS NULL`;

/** How a column is selected. 64-bit and decimal numbers would lose precision as JSON numbers. */
export function selected(col: string, c: ColumnInfo): string {
  if (isZoneless(c)) return `${col} AT TIME ZONE 'UTC'`;
  return /^(bigint|numeric)/.test(c.type) ? `${col}::text` : col;
}

/** Moments are written as they are in a record, because links and groups compare the two. */
export const text = (col: string, c: ColumnInfo) =>
  c.kind === "datetime" ? `(to_json(${selected(col, c)}) #>> '{}')` : `${col}::text`;
