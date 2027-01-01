import { choicesIn, withChoices } from "../checks.ts";
import type { ColumnInfo, ForeignKey, TableInfo } from "../inspect.ts";
import type { Tx } from "../types.ts";
import { kindOf } from "./types.ts";

interface ColumnRow {
  table: string;
  schema: string;
  name: string;
  type: string;
  full: string;
  nullable: string;
  initial: string | null;
  extra: string;
  length: number | string | null;
  scale: number | string | null;
  expression: string | null;
}
interface KeyRow {
  table: string;
  schema: string;
  name: string;
  column: string;
  toSchema: string | null;
  toTable: string | null;
  toColumn: string | null;
}

const OWN = "('mysql', 'sys', 'information_schema', 'performance_schema')";

/** Every table of the connection's database, or only the one at this path, also if it's a view. */
export async function mysqlTables(tx: Tx, only?: string[]): Promise<TableInfo[]> {
  const mariadb = await checkVersion(tx);
  const [name, schema] = only?.toReversed() ?? [];
  if (only && only.length > 2) return [];
  const query = <T>(columns: string, from: string, order: string) =>
    tx.query<T>(
      `SELECT ${columns} FROM information_schema.${from}
       WHERE x.TABLE_SCHEMA = ${schema ? "?" : "DATABASE()"} AND x.TABLE_SCHEMA NOT IN ${OWN}
       ${name ? "AND x.TABLE_NAME = ?" : ""} ORDER BY x.TABLE_NAME, ${order}`,
      [schema, name].filter((v) => v !== undefined),
    );
  const at = "x.TABLE_SCHEMA AS `schema`, x.TABLE_NAME AS `table`";
  const tables = await query<{ schema: string; table: string; type: string; n: unknown }>(
    `${at}, x.TABLE_TYPE AS type, x.TABLE_ROWS AS n`,
    "TABLES x",
    "x.TABLE_SCHEMA",
  );
  const columns = await query<ColumnRow>(
    `${at}, x.COLUMN_NAME AS name, x.DATA_TYPE AS type, x.COLUMN_TYPE AS full,
     x.CHARACTER_MAXIMUM_LENGTH AS length,
     COALESCE(x.DATETIME_PRECISION, x.NUMERIC_SCALE) AS scale, x.IS_NULLABLE AS nullable, x.COLUMN_DEFAULT AS initial, x.EXTRA AS extra,
     x.GENERATION_EXPRESSION AS expression`,
    "COLUMNS x",
    "x.ORDINAL_POSITION",
  );
  const keys = await query<KeyRow>(
    `${at}, x.CONSTRAINT_NAME AS name, x.COLUMN_NAME AS \`column\`,
     x.REFERENCED_TABLE_SCHEMA AS toSchema, x.REFERENCED_TABLE_NAME AS toTable,
     x.REFERENCED_COLUMN_NAME AS toColumn`,
    "KEY_COLUMN_USAGE x",
    "x.CONSTRAINT_NAME, x.ORDINAL_POSITION",
  );
  const checks = await readChecks(tx, mariadb, schema);
  return tables
    .filter((t) => name || /(TABLE|VIEW)$/.test(t.type))
    .map((t) => {
      const rules = checks.filter((c) => c.table === t.table).map((c) => c.rule);
      // MariaDB stores JSON as text with a check, and that check is all that tells them apart.
      const json = (name: string) =>
        mariadb && rules.some((r) => r.toLowerCase() === `json_valid(\`${name}\`)`.toLowerCase());
      const own = keys.filter((k) => k.table === t.table);
      const described = columns
        .filter((c) => c.table === t.table)
        .map((c) => describe(c, mariadb, json(c.name)));
      return {
        schema: t.schema,
        name: t.table,
        ...(t.type.endsWith("VIEW") ? { view: true as const } : {}),
        columns: withChoices(
          described,
          rules.flatMap((rule) => choicesIn(rule, true)),
        ),
        primaryKey: own.filter((k) => k.name === "PRIMARY").map((k) => k.column),
        foreignKeys: foreignKeys(own),
        estimatedRows: t.n === null ? null : Number(t.n),
      };
    })
    .toSorted((a, b) => Number(b.name === name) - Number(a.name === name));
}

async function readChecks(tx: Tx, mariadb: boolean, schema: string | undefined) {
  const where = `c.CONSTRAINT_SCHEMA = ${schema ? "?" : "DATABASE()"}`;
  const found = await tx.query<{ table: string; rule: string }>(
    mariadb
      ? `SELECT c.TABLE_NAME AS \`table\`, c.CHECK_CLAUSE AS rule
         FROM information_schema.CHECK_CONSTRAINTS c WHERE ${where}`
      : `SELECT t.TABLE_NAME AS \`table\`, c.CHECK_CLAUSE AS rule
         FROM information_schema.CHECK_CONSTRAINTS c JOIN information_schema.TABLE_CONSTRAINTS t
           ON t.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND t.CONSTRAINT_NAME = c.CONSTRAINT_NAME
           AND t.CONSTRAINT_TYPE = 'CHECK' WHERE ${where}`,
    schema ? [schema] : [],
  );
  if (mariadb) return found;
  return found.map((c) => {
    const rule = c.rule.replace(/\\([\s\S])/g, "$1");
    // MySQL gives the bytes of these clauses as if each were a letter.
    const real = Buffer.from(rule, "latin1").toString("utf8");
    return { ...c, rule: /[\u0100-\uffff]/.test(rule) || real.includes("\ufffd") ? rule : real };
  });
}

/** Older versions lack the byte by byte collation, without which scopes would match too much. */
async function checkVersion(tx: Tx): Promise<boolean> {
  const [row] = await tx.query<{ version: string }>("SELECT VERSION() AS version");
  const version = row?.version ?? "";
  // Some MariaDB versions put 5.5.5- in front of their own version.
  const [major = 0, minor = 0, patch = 0] = version
    .replace(/^5\.5\.5-/, "")
    .split(/[.-]/)
    .map(Number);
  const mariadb = /mariadb/i.test(version);
  const number = major * 10_000 + minor * 100 + patch;
  if (number < (mariadb ? 100_600 : 80_019)) {
    throw new Error(`MySQL 8.0.19 or MariaDB 10.6 is the oldest that works. This is ${version}.`);
  }
  return mariadb;
}

function describe(c: ColumnRow, mariadb: boolean, json: boolean): ColumnInfo {
  const short = /^(tinyint|bit)\(1\)$/.test(c.full) ? c.full : c.type;
  const type = json ? "json" : / unsigned/.test(c.full) ? `${short} unsigned` : short;
  const generated = /GENERATED/.test(c.extra) && !/DEFAULT_GENERATED/.test(c.extra);
  const initial = mariadb && c.initial === "NULL" ? null : c.initial;
  return {
    name: c.name,
    type,
    kind: kindOf(type),
    nullable: c.nullable === "YES",
    hasDefault: !generated && (initial !== null || /auto_increment/.test(c.extra)),
    generated,
    ...(/^(var)?(char|binary)$/.test(type) ? { length: Number(c.length) } : {}),
    ...(/^(decimal|datetime|timestamp)/.test(type) ? { scale: Number(c.scale) } : {}),
    ...(type === "enum" ? { options: choices(c.full) } : {}),
  };
}

const ESCAPES: Record<string, string> = { "0": "\0", n: "\n", r: "\r", Z: "\x1a" };
/** Reads enum('a','it''s'). */
const choices = (full: string) =>
  [...full.matchAll(/'((?:[^'\\]|''|\\.)*)'/gs)].map(([, text = ""]) =>
    text.replace(/''|\\(.)/gs, (_, escaped) => (escaped ? (ESCAPES[escaped] ?? escaped) : "'")),
  );

function foreignKeys(keys: KeyRow[]): ForeignKey[] {
  const found = new Map<string, ForeignKey>();
  for (const k of keys) {
    if (!k.toTable || !k.toColumn) continue;
    const table = k.toSchema === k.schema ? k.toTable : `${k.toSchema}.${k.toTable}`;
    const key = found.get(k.name) ?? { columns: [], table, references: [] };
    found.set(k.name, key);
    key.columns.push(k.column);
    key.references.push(k.toColumn);
  }
  return [...found.values()];
}
