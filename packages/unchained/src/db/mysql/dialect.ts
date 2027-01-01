import { columnSql, type Dialect } from "../dialect.ts";
import type { Row } from "../types.ts";
import { approximate } from "../values.ts";
import { keyType, mysqlInsert, mysqlRefuses } from "./insert.ts";
import { mysqlRights } from "./rights.ts";
import { mysqlTables } from "./tables.ts";
import { formOf } from "./types.ts";
import * as values from "./values.ts";

const { ident } = values;

const PERIOD = {
  day: (at: string) => `DATE_FORMAT(${at}, '%Y-%m-%d')`,
  week: (at: string) => `DATE_FORMAT(DATE_SUB(${at}, INTERVAL WEEKDAY(${at}) DAY), '%Y-%m-%d')`,
  month: (at: string) => `DATE_FORMAT(${at}, '%Y-%m-01')`,
};

/** MySQL and MariaDB. What one of them lacks is inside a comment that only the other runs. */
export const mysqlDialect: Dialect = {
  name: "mysql",
  ident,
  placeholder: () => "?",
  tables: mysqlTables,
  refuses: mysqlRefuses,
  rights: mysqlRights,
  keyType,

  computed: values.computed,
  value: values.value,
  equals: (col, c, text, params) => values.among(col, c, [text], params),
  among: values.among,
  compare: values.compare,
  contains: values.contains,
  isEmpty: values.isEmpty,
  text: values.text,
  order: (expression, direction) => `${expression} IS NULL, ${expression} ${direction}`,
  nullsLast: (direction) => direction === "DESC",

  bucket: (col, c, interval) =>
    `CASE WHEN ${values.isEmpty(col, c)} THEN NULL ELSE ${PERIOD[interval](col)} END`,
  measure(measure, col, c) {
    if (measure !== "avg") return `${measure}(${col})`;
    // AVG() keeps four decimals. Multiplying first makes the division keep more.
    const sum = formOf(c) === "float" ? `SUM(${col})` : `SUM(${col}) * 1.000000`;
    return `ROUND(${sum} / COUNT(${col}), 6)`;
  },
  number: (c, text) => (formOf(c) === "float" ? approximate(text) : text),
  cast: (expression) => `CAST(${expression} AS CHAR)`,

  async select(tx, { table, columns, all, tail, params }) {
    const at = (name: string) => `b.${ident(name)}`;
    // Joined with CONCAT, which gives null if any part is: better no version than a wrong one.
    const version = all.map((c) => values.digest(at(c.name), c)).join(", '/', ");
    const list = columns.map(
      (c, i) => `${values.selected(columnSql(mysqlDialect, c), c)} AS c${i}`,
    );
    const rows = await tx.query(
      `SELECT SHA2(CONCAT(${version}), 256) AS v, ${list.join(", ")} FROM ${table} b WHERE ${tail}`,
      params.values,
    );
    return rows.map((raw) => {
      if (!raw.v) throw new Error(`Couldn't compute the version of a record in ${table}`);
      const row: Row = { $version: raw.v };
      for (const [i, c] of columns.entries()) row[c.name] = values.decode(c, raw[`c${i}`]);
      return row;
    });
  },
  async lock(tx, table, where, params) {
    await tx.query(`SELECT 1 FROM ${table} b WHERE ${where} FOR UPDATE`, params.values);
  },
  insert: mysqlInsert,
};
