import { createHash } from "node:crypto";
import { columnSql, type Dialect, Params } from "../dialect.ts";
import type { Row } from "../types.ts";
import { approximate } from "../values.ts";
import { sqliteTables } from "./tables.ts";
import { formOf } from "./types.ts";
import * as values from "./values.ts";

const { ident } = values;

const PERIOD = {
  day: (at: string) => `strftime('%Y-%m-%d', ${at})`,
  // On to Sunday, unless it is one, and then back to the Monday before.
  week: (at: string) => `date(${at}, 'weekday 0', '-6 days')`,
  month: (at: string) => `strftime('%Y-%m-01', ${at})`,
};

/** A value together with its type and length, so that no two rows give the same text. */
function signature(raw: unknown): string {
  if (raw == null) return "-";
  const text = raw instanceof Uint8Array ? Buffer.from(raw).toString("hex") : String(raw);
  return `${raw instanceof Uint8Array ? "bytes" : typeof raw}:${text.length}:${text}`;
}

export const sqliteDialect: Dialect = {
  name: "sqlite",
  ident,
  placeholder: () => "?",
  tables: sqliteTables,
  async refuses(tx, path) {
    const [name] = path.toReversed();
    const [table] = await tx.query<{ type: string }>(
      "SELECT type FROM pragma_table_list WHERE schema = 'main' AND name = ? COLLATE NOCASE",
      [name],
    );
    return table?.type === "table" ? null : "only ordinary tables can be changed, not views";
  },
  // Whoever can open the file can do everything.
  rights: async () => ({ level: null, canRead: () => true }),
  keyType: (c) => formOf(c),

  computed: values.computed,
  value: values.value,
  equals: (col, c, text, params) => values.among(col, c, [text], params),
  among: values.among,
  compare: values.compare,
  contains: values.contains,
  isEmpty: values.isEmpty,
  text: values.text,
  order: (expression, direction) => `${expression} ${direction} NULLS LAST`,
  nullsLast: (direction) => direction === "DESC",

  bucket: (col, _, interval) => PERIOD[interval](values.dateOf(col)),
  measure: (measure, col) => (measure === "avg" ? `round(avg(${col}), 6)` : `${measure}(${col})`),
  number: (_, text) => (/^-?\d+$/.test(text) ? text : approximate(text)),
  cast: (expression) => `CAST(${expression} AS TEXT)`,

  async select(tx, { table, columns, all, tail, params }) {
    const read = [...all, ...columns.filter((c) => c.expression)];
    const list = read.map((c, i) => `${columnSql(sqliteDialect, c)} AS c${i}`).join(", ");
    const rows = await tx.query(`SELECT ${list} FROM ${table} b WHERE ${tail}`, params.values);
    const wanted = columns.map((c) => ({ c, i: read.findIndex((x) => x.name === c.name) }));
    return rows.map((raw) => {
      // SQLite runs in this process and can't hash, so the whole row is read here. Only the
      // wanted columns and the digest go any further.
      const whole = all.map((_, i) => signature(raw[`c${i}`])).join("\n");
      const row: Row = { $version: createHash("sha256").update(whole).digest("hex") };
      for (const { c, i } of wanted) row[c.name] = values.decode(c, raw[`c${i}`]);
      return row;
    });
  },
  // A transaction that writes keeps every other one out from its start.
  lock: async () => {},
  async insert(tx, { table, keys, values: given }) {
    const params = new Params(sqliteDialect);
    const names = given.map((v) => ident(v.column.name)).join(", ");
    const list = given.map((v) => values.value(v.column, v.text, params)).join(", ");
    const key = keys.map((k, i) => `${values.text(ident(k.name), k)} AS k${i}`);
    const [added] = await tx.query<Record<string, string>>(
      `INSERT INTO ${table} ${given.length ? `(${names}) VALUES (${list})` : "DEFAULT VALUES"}
       RETURNING ${key.join(", ")}`,
      params.values,
    );
    return added ? keys.map((_, i) => added[`k${i}`] as string) : null;
  },
};
