import { choicesInTable, withChoices } from "../checks.ts";
import type { ColumnInfo, ForeignKey, TableInfo } from "../inspect.ts";
import type { Tx } from "../types.ts";
import { formOf, kindOf, sizes } from "./types.ts";
import { ident } from "./values.ts";

interface ListRow {
  name: string;
  type: string;
  withoutRowid: number;
}
interface ColumnRow {
  name: string;
  type: string;
  notnull: number;
  initial: string | null;
  pk: number;
  hidden: number;
}
interface KeyRow {
  id: number;
  table: string;
  from: string;
  to: string | null;
}

/** Every table in the file, or only the one at this path, which may also be a view. */
export async function sqliteTables(tx: Tx, only?: string[]): Promise<TableInfo[]> {
  const [name, schema = "main"] = only?.toReversed() ?? [];
  if (schema !== "main" || (only && only.length > 2)) return [];
  const list = await tx.query<ListRow>(
    `SELECT name, type, wr AS withoutRowid FROM pragma_table_list WHERE schema = 'main'
     AND name NOT LIKE 'sqlite!_%' ESCAPE '!' AND ${name ? "name = ? COLLATE NOCASE" : "type IN ('table', 'view')"}
     ORDER BY name`,
    name ? [name] : [],
  );
  const tables: TableInfo[] = [];
  for (const t of list) {
    const view = t.type === "view" || undefined;
    const found = describe(tx, t).then((x) => (view ? { ...x, view } : x));
    // A view of something that was dropped stays in the file, and can't even be described.
    const table = await (view && !name ? found.catch(() => null) : found);
    if (table) tables.push(table);
  }
  return tables;
}

const columnsOf = (tx: Tx, table: string) =>
  tx.query<ColumnRow>(
    `SELECT name, lower(type) AS type, "notnull", dflt_value AS initial, pk, hidden
     FROM pragma_table_xinfo(?) WHERE hidden <> 1 ORDER BY cid`,
    [table],
  );
const keyOf = (columns: ColumnRow[]) =>
  columns
    .filter((c) => c.pk > 0)
    .toSorted((a, b) => a.pk - b.pk)
    .map((c) => c.name);

async function describe(tx: Tx, t: ListRow): Promise<TableInfo> {
  const rows = await columnsOf(tx, t.name);
  const primaryKey = keyOf(rows);
  const columns: ColumnInfo[] = [];
  for (const c of rows) {
    // This column is another name for the number SQLite gives every row.
    const counter = c.type === "integer" && primaryKey.length === 1 && c.pk === 1;
    const isCounter = counter && !t.withoutRowid;
    const generated = c.hidden > 1;
    const [length] = sizes(c.type);
    columns.push({
      name: c.name,
      type: c.type,
      kind: kindOf(c.type, await storage(tx, t.name, c)),
      // SQLite allows a missing key, which no one could ever open.
      nullable: !c.notnull && !c.pk,
      hasDefault: !generated && (isCounter || (c.initial ?? "NULL").toUpperCase() !== "NULL"),
      generated,
      ...(formOf(c) === "text" && length ? { length } : {}),
    });
  }
  const [made] = await tx.query<{ sql: string | null }>(
    "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?",
    [t.name],
  );
  return {
    ...{ schema: "main", name: t.name, primaryKey },
    columns: withChoices(columns, choicesInTable(made?.sql ?? "")),
    foreignKeys: await foreignKeys(tx, t.name),
    estimatedRows: await estimate(tx, t.name),
  };
}

/**
 * How a date column stores its dates. Some libraries use text and others a number, and the type
 * doesn't tell. Only the kind of one value is read, not the value.
 */
async function storage(tx: Tx, table: string, c: ColumnRow): Promise<string | undefined> {
  const form = formOf(c);
  if (form !== "date" && form !== "datetime") return undefined;
  const col = `b.${ident(c.name)}`;
  const [found] = await tx.query<{ type: string }>(
    `SELECT typeof(${col}) AS type FROM ${ident(table)} b WHERE ${col} IS NOT NULL LIMIT 1`,
  );
  return found?.type;
}

async function foreignKeys(tx: Tx, table: string): Promise<ForeignKey[]> {
  const rows = await tx.query<KeyRow>(
    `SELECT id, "table", "from", "to" FROM pragma_foreign_key_list(?) ORDER BY id, seq`,
    [table],
  );
  return Promise.all(
    [...Map.groupBy(rows, (r) => r.id).values()].map(async (parts) => {
      const to = parts[0]?.table as string;
      const named = parts.flatMap((p) => p.to ?? []);
      // REFERENCES without a column means the other table's key.
      const references = named.length ? named : keyOf(await columnsOf(tx, to));
      return { columns: parts.map((p) => p.from), table: to, references };
    }),
  );
}

/** SQLite only counts rows when someone runs ANALYZE. */
async function estimate(tx: Tx, table: string): Promise<number | null> {
  const [has] = await tx.query("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_stat1'");
  if (!has) return null;
  const [found] = await tx.query<{ stat: string }>(
    "SELECT stat FROM sqlite_stat1 WHERE tbl = ? AND stat IS NOT NULL LIMIT 1",
    [table],
  );
  return found ? Number.parseInt(found.stat, 10) : null;
}
