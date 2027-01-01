import { type Inserting, Params } from "../dialect.ts";
import type { Tx } from "../types.ts";
import { formOf } from "./types.ts";
import { among, ident, text, value } from "./values.ts";

/** Defaults we can work out ourselves, and so know the key that will be used. */
const KNOWN = /^uuid(_v[47])?\(\)$|^uuid_to_bin\(uuid\(\)(,([01]|true|false))?\)$/i;

interface KeyDefault {
  auto: boolean;
  /** An expression that gives a new key. */
  expression: string | null;
}

async function keyDefault(tx: Tx, path: string[], key: string): Promise<KeyDefault | null> {
  const [name, schema] = path.toReversed();
  const [found] = await tx.query<{ initial: string | null; extra: string }>(
    `SELECT COLUMN_DEFAULT AS initial, EXTRA AS extra FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ${schema ? "?" : "DATABASE()"} AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [schema, name, key].filter((v) => v !== undefined),
  );
  if (!found) return null;
  const initial = found.initial?.replaceAll(" ", "") ?? "";
  return {
    auto: /auto_increment/.test(found.extra),
    expression: KNOWN.test(initial) ? initial : null,
  };
}

/** See Dialect.refuses. */
export async function mysqlRefuses(
  tx: Tx,
  path: string[],
  key: string,
  namesKey: boolean,
): Promise<string | null> {
  const [name, schema] = path.toReversed();
  const [table] = await tx.query<{ safe: string | null }>(
    `SELECT e.TRANSACTIONS AS safe FROM information_schema.TABLES t
     LEFT JOIN information_schema.ENGINES e ON e.ENGINE = t.ENGINE
     WHERE t.TABLE_SCHEMA = ${schema ? "?" : "DATABASE()"} AND t.TABLE_NAME = ?`,
    [schema, name].filter((v) => v !== undefined),
  );
  if (table?.safe !== "YES") {
    return "only tables with transactions, such as InnoDB, can be changed. Leave out its actions, or convert it";
  }
  if (namesKey) return null;
  const from = await keyDefault(tx, path, key);
  if (from?.auto || from?.expression) return null;
  return `MySQL doesn't say which "${key}" a new record got, so add it to create.fields`;
}

/** See Dialect.insert. MySQL can't return a new row, so its key has to be known another way. */
export async function mysqlInsert(tx: Tx, row: Inserting): Promise<string | null> {
  const { table, key } = row;
  const values = [...row.values];
  const given = values.find((v) => v.column.name === key.name)?.text;
  let id = given ?? null;
  if (id === null) {
    const from = await keyDefault(tx, row.path, key.name);
    if (from?.expression) {
      const [made] = await tx.query<{ id: string }>(`SELECT ${text(from.expression, key)} AS id`);
      id = made?.id ?? null;
      values.push({ column: key, text: id });
    } else if (!from?.auto) {
      throw new Error(`Can't tell which "${key.name}" a new record in ${table} would get`);
    }
  }
  const params = new Params(tx.dialect);
  const columns = values.map((v) => ident(v.column.name)).join(", ");
  const list = values.map((v) => value(v.column, v.text, params)).join(", ");
  await tx.query(`INSERT INTO ${table} (${columns}) VALUES (${list})`, params.values);
  if (id === null) {
    const [last] = await tx.query<{ id: string }>("SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id");
    return last?.id ?? null;
  }
  // The key as MySQL writes it: 01 and 1 are the same number.
  const where = new Params(tx.dialect);
  const col = `b.${ident(key.name)}`;
  const [added] = await tx.query<{ id: string }>(
    `SELECT ${text(col, key)} AS id FROM ${table} b WHERE ${among(col, key, [id], where)}`,
    where.values,
  );
  return added?.id ?? null;
}

/** MySQL's own rule for which key types are written the same way. */
export const keyType = (c: Parameters<typeof formOf>[0]) => {
  const form = formOf(c);
  return form === "integer" ? "integer" : form === "text" ? "text" : c.type;
};
