import { type Inserting, Params } from "../dialect.ts";
import type { ColumnInfo } from "../inspect.ts";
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
  unnamed: string[],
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
  for (const key of unnamed) {
    const from = await keyDefault(tx, path, key);
    if (from?.auto || from?.expression) continue;
    return `MySQL doesn't say which "${key}" a new record got, so add it to create.fields or defaults`;
  }
  return null;
}

/** See Dialect.insert. MySQL can't return a new row, so its key has to be known another way. */
export async function mysqlInsert(tx: Tx, row: Inserting): Promise<string[] | null> {
  const { table, keys } = row;
  const values = [...row.values];
  /** The key as far as it is known. At most one column can count by itself. */
  const key = new Map<ColumnInfo, string | null>();
  for (const k of keys) {
    const given = values.find((v) => v.column.name === k.name)?.text ?? null;
    key.set(k, given);
    if (given !== null) continue;
    const from = await keyDefault(tx, row.path, k.name);
    if (from?.expression) {
      const [made] = await tx.query<{ id: string }>(`SELECT ${text(from.expression, k)} AS id`);
      key.set(k, made?.id ?? null);
      values.push({ column: k, text: made?.id ?? null });
    } else if (!from?.auto) {
      throw new Error(`Can't tell which "${k.name}" a new record in ${table} would get`);
    }
  }
  const params = new Params(tx.dialect);
  const columns = values.map((v) => ident(v.column.name)).join(", ");
  const list = values.map((v) => value(v.column, v.text, params)).join(", ");
  await tx.query(`INSERT INTO ${table} (${columns}) VALUES (${list})`, params.values);
  const counted = keys.find((k) => key.get(k) === null);
  if (counted) {
    const [last] = await tx.query<{ id: string }>("SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id");
    if (!last) return null;
    key.set(counted, last.id);
  }
  // The key as MySQL writes it: 01 and 1 are the same number.
  const where = new Params(tx.dialect);
  const at = (k: ColumnInfo) => `b.${ident(k.name)}`;
  const shown = keys.map((k, i) => `${text(at(k), k)} AS k${i}`).join(", ");
  const same = keys.map((k) => among(at(k), k, [key.get(k) as string], where)).join(" AND ");
  const [added] = await tx.query<Record<string, string>>(
    `SELECT ${shown} FROM ${table} b WHERE ${same}`,
    where.values,
  );
  return added ? keys.map((_, i) => added[`k${i}`] as string) : null;
}

/** MySQL's own rule for which key types are written the same way. */
export const keyType = (c: Parameters<typeof formOf>[0]) => {
  const form = formOf(c);
  return form === "integer" ? "integer" : form === "text" ? "text" : c.type;
};
