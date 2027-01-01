import { type Dialect, likePattern } from "../dialect.ts";
import type { ColumnInfo } from "../inspect.ts";
import type { Row } from "../types.ts";
import { postgresRights } from "./rights.ts";
import { postgresTables } from "./tables.ts";

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** 64-bit and decimal numbers travel as text: JSON numbers would lose precision. */
const exact = (c: ColumnInfo) => (/^(bigint|numeric)/.test(c.type) ? "::text" : "");

const DIGEST = "encode(sha256(convert_to(row_to_json(b)::text, 'UTF8')), 'hex')";

/** Keys compare as text across databases, so both sides must write the same key the same way. */
const keyType = (c: ColumnInfo) =>
  /^(smallint|integer|bigint)$/.test(c.type)
    ? "integer"
    : /^(text|character varying)$/.test(c.type)
      ? "text"
      : c.type;

/**
 * Values travel as text and Postgres converts them, so it is also what refuses a wrong format.
 * A type has no length here: a cast to varchar(3) would silently cut values.
 */
export const postgresDialect: Dialect = {
  name: "postgres",
  ident,
  placeholder: (n) => `$${n}`,
  tables: (tx, only) => postgresTables(tx, only?.map(ident).join(".")),
  // Every table takes part in transactions and can return the key of a new row.
  refuses: async () => null,
  rights: postgresRights,
  keyType,

  value: (c, text, params) => `${params.add(text)}::text::${c.type}`,
  equals: (col, c, text, params) => `${col} = ${params.add(text)}::text::${c.type}`,
  // One parameter, however many there are.
  among: (col, c, texts, params) => `${col} = ANY(ARRAY(SELECT
    jsonb_array_elements_text(${params.add(JSON.stringify(texts))}::text::jsonb)::${c.type}))`,
  compare: (col, c, operator, text, params) =>
    `${col} ${operator} ${params.add(text)}::text::${c.type}`,
  contains: (col, _, term, params) =>
    `${col}::text ILIKE ${params.add(likePattern(term))}::text ESCAPE '!'`,
  isEmpty: (col, c) => (c.kind === "text" ? `COALESCE(${col}::text, '') = ''` : `${col} IS NULL`),
  text: (col) => `${col}::text`,
  order: (expression, direction) => `${expression} ${direction} NULLS LAST`,

  bucket(col, c, interval) {
    const utc = c.type === "timestamp with time zone" ? " AT TIME ZONE 'UTC'" : "::timestamp";
    return `to_char(date_trunc('${interval}', ${col}${utc}), 'YYYY-MM-DD')`;
  },
  measure(measure, col) {
    const value = `${measure}(${col}::numeric)`;
    return measure === "avg" ? `round(${value}, 6)` : value;
  },
  number: (_, text) => text,
  cast: (expression) => `${expression}::text`,

  async select(tx, { table, columns, tail, params }) {
    const list = columns.map((c) => `b.${ident(c.name)}${exact(c)} AS ${ident(c.name)}`);
    const rows = await tx.query<{ j: string }>(
      `SELECT row_to_json(t)::text AS j FROM
         (SELECT ${DIGEST} AS "$version", ${list.join(", ")} FROM ${table} b WHERE ${tail}) t`,
      params.values,
    );
    return rows.map((x) => JSON.parse(x.j) as Row);
  },
  async lock(tx, table, where, params) {
    await tx.query(`SELECT 1 FROM ${table} b WHERE ${where} FOR UPDATE`, params.values);
  },
  async insert(tx, { table, key, values }) {
    const params: unknown[] = values.map((v) => v.text);
    const names = values.map((v) => ident(v.column.name)).join(", ");
    const given = values.map((v, i) => `$${i + 1}::text::${v.column.type}`).join(", ");
    const [added] = await tx.query<{ id: string }>(
      `INSERT INTO ${table} AS b ${values.length ? `(${names}) VALUES (${given})` : "DEFAULT VALUES"}
       RETURNING b.${ident(key.name)}::text AS id`,
      params,
    );
    return added?.id ?? null;
  },
};
