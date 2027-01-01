import { columnSql, type Dialect, Params } from "../dialect.ts";
import type { ColumnInfo } from "../inspect.ts";
import type { Row } from "../types.ts";
import { postgresRights } from "./rights.ts";
import { postgresTables } from "./tables.ts";
import * as values from "./values.ts";

const { ident } = values;

/** With .* because b alone would be a column of that name, if the table has one. */
const DIGEST = "encode(sha256(convert_to(row_to_json(b.*)::text, 'UTF8')), 'hex')";

/** Keys compare as text across databases, so both sides must write the same key the same way. */
const keyType = (c: ColumnInfo) =>
  /^(smallint|integer|bigint)$/.test(c.type)
    ? "integer"
    : /^(text|character varying)$/.test(c.type)
      ? "text"
      : c.type;

export const postgresDialect: Dialect = {
  name: "postgres",
  ident,
  placeholder: (n) => `$${n}`,
  tables: (tx, only) => postgresTables(tx, only?.map(ident).join(".")),
  // Every table takes part in transactions and can return the key of a new row.
  refuses: async () => null,
  rights: postgresRights,
  keyType,

  computed: values.computed,
  value: values.value,
  equals: values.equals,
  among: values.among,
  compare(col, c, operator, text, params) {
    const found = `${col} ${operator} ${values.value(c, text, params)}`;
    // To Postgres, "not a number" is larger than any number.
    const nan = operator.startsWith(">") && /^(numeric|real|double precision)$/.test(c.type);
    return nan ? `(${found} AND ${col} <> 'NaN')` : found;
  },
  contains: values.contains,
  isEmpty: values.isEmpty,
  text: values.text,
  order: (expression, direction) => `${expression} ${direction} NULLS LAST`,
  nullsLast: (direction) => direction === "ASC",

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
    const list = columns.map(
      (c, i) => `${values.selected(columnSql(postgresDialect, c), c)} AS c${i}`,
    );
    // The innermost part picks the rows, so versions are only computed for those.
    const rows = await tx.query<{ j: string }>(
      `SELECT row_to_json(t.*)::text AS j FROM
         (SELECT ${DIGEST} AS v, ${list.join(", ")}
          FROM (SELECT b.* FROM ${table} b WHERE ${tail}) b) t`,
      params.values,
    );
    return rows.map((x) => {
      const raw = JSON.parse(x.j) as Row;
      const row: Row = { $version: raw.v };
      for (const [i, c] of columns.entries()) row[c.name] = raw[`c${i}`];
      return row;
    });
  },
  async lock(tx, table, where, params) {
    await tx.query(`SELECT 1 FROM ${table} b WHERE ${where} FOR UPDATE`, params.values);
  },
  async insert(tx, { table, keys, values: given }) {
    const params = new Params(postgresDialect);
    const names = given.map((v) => ident(v.column.name)).join(", ");
    const list = given.map((v) => values.value(v.column, v.text, params)).join(", ");
    const key = keys.map((k, i) => `${values.text(`b.${ident(k.name)}`, k)} AS k${i}`);
    const [added] = await tx.query<Record<string, string>>(
      `INSERT INTO ${table} AS b ${given.length ? `(${names}) VALUES (${list})` : "DEFAULT VALUES"}
       RETURNING ${key.join(", ")}`,
      params.values,
    );
    return added ? keys.map((_, i) => added[`k${i}`] as string) : null;
  },
};
