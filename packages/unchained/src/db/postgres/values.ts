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

/**
 * Types whose own "=" is right: what it calls equal is one value, perhaps written in two ways. All
 * others are suspect. citext ignores letter case, a collation can ignore accents and spaces too,
 * and a domain can be made from either of them.
 */
const EXACT =
  /^(smallint|integer|bigint|numeric|real|double precision|boolean|date|uuid|bytea|timestamp .*)$/;

/** As text that only equals the same text. The collation of a column could say otherwise. */
const plain = (sql: string) => `(${sql})::text COLLATE "C"`;

/**
 * What the column calls equal, which can use its index, and of those only what really is. Both
 * sides are turned into text from the column's type, so a uuid may still be given in capitals.
 */
const exactly = (c: ColumnInfo, first: string, second: () => string) =>
  EXACT.test(c.type) ? first : `(${first} AND ${second()})`;

export function equals(col: string, c: ColumnInfo, text: string, params: Params): string {
  const given = value(c, text, params);
  return exactly(c, `${col} = ${given}`, () => `${plain(col)} = ${plain(given)}`);
}

/** Equal to any of these. One parameter, however many there are. */
export function among(col: string, c: ColumnInfo, texts: string[], params: Params): string {
  // A single word, such as x, would be the table's own column if it has one of that name.
  const given = `jsonb_array_elements_text(${params.add(JSON.stringify(texts))}::text::jsonb) given(item)`;
  const one = typed("given.item", c);
  const any = (left: string, right: string) =>
    `${left} = ANY(ARRAY(SELECT ${right} FROM ${given}))`;
  return exactly(c, any(col, one), () => any(plain(col), plain(one)));
}

/** A search ignores letter case its own way, which the collation of a column may not allow. */
export function contains(col: string, c: ColumnInfo, term: string, params: Params): string {
  if (c.kind !== "list") {
    const pattern = params.add(likePattern(term));
    return `(${col}::text COLLATE "default") ILIKE ${pattern}::text ESCAPE '!'`;
  }
  const given = `${params.add(term)}::text`;
  const item = { ...c, type: c.type.slice(0, -2) };
  return exactly(
    item,
    `${col} @> ARRAY[${given}]::${c.type}`,
    () => `${plain(given)} = ANY(${col}::text[])`,
  );
}

export function isEmpty(col: string, c: ColumnInfo): string {
  if (c.kind === "list") return `COALESCE(cardinality(${col}), 0) = 0`;
  return c.kind === "text" ? `COALESCE(${plain(col)}, '') = ''` : `${col} IS NULL`;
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
export function text(col: string, c: ColumnInfo): string {
  if (c.kind === "datetime") return `(to_json(${selected(col, c)}) #>> '{}')`;
  return EXACT.test(c.type) ? `${col}::text` : plain(col);
}
