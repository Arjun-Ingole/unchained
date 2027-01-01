import type { Db } from "./types.ts";

export type Kind = "text" | "number" | "boolean" | "date" | "datetime" | "enum" | "json";

export interface ColumnInfo {
  name: string;
  /** The database's own name for the type, without its length or precision. */
  type: string;
  kind: Kind;
  nullable: boolean;
  /** The database fills it in when it is left out: a default or a counter. */
  hasDefault: boolean;
  /** Always set by the database, so it can't be written. */
  generated: boolean;
  /** The choices of an enum, in the order the database sorts them. */
  options?: string[];
}
export interface ForeignKey {
  columns: string[];
  /** Like `name` for a table in the same schema, otherwise "schema.name". */
  table: string;
  references: string[];
}
export interface TableInfo {
  schema: string;
  name: string;
  columns: ColumnInfo[];
  /** Empty without a primary key, and several columns for a composite one. */
  primaryKey: string[];
  foreignKeys: ForeignKey[];
  /** From the database's statistics, so it can be outdated. Null when it has none yet. */
  estimatedRows: number | null;
}

/** What a Postgres type is to the interface and the filters. */
export function kindOf(type: string, isEnum: boolean): Kind {
  if (isEnum) return "enum";
  if (type === "boolean") return "boolean";
  if (type === "date") return "date";
  if (type.startsWith("timestamp") && !type.endsWith("[]")) return "datetime";
  if (/^(smallint|integer|bigint|numeric|real|double precision)$/.test(type)) return "number";
  if (type === "json" || type === "jsonb") return "json";
  return "text";
}

/** Key columns in the order of the key, as a JSON list. */
const names = (table: string, numbers: string) =>
  `(SELECT json_agg(a.attname ORDER BY k.n) FROM unnest(${numbers}::int2[]) WITH ORDINALITY k(num, n)
     JOIN pg_attribute a ON a.attrelid = ${table} AND a.attnum = k.num)`;

const TABLES = `
  SELECT json_build_object(
    'schema', n.nspname, 'name', t.relname,
    'estimatedRows', CASE WHEN t.reltuples >= 0 THEN t.reltuples::bigint END,
    'primaryKey', COALESCE((SELECT ${names("t.oid", "c.conkey")} FROM pg_constraint c
       WHERE c.conrelid = t.oid AND c.contype = 'p'), '[]'),
    'foreignKeys', COALESCE((SELECT json_agg(json_build_object(
         'columns', ${names("t.oid", "c.conkey")},
         'table', CASE WHEN f.relnamespace = t.relnamespace THEN f.relname::text
           ELSE fn.nspname || '.' || f.relname END,
         'references', ${names("f.oid", "c.confkey")}) ORDER BY c.conname)
       FROM pg_constraint c JOIN pg_class f ON f.oid = c.confrelid
       JOIN pg_namespace fn ON fn.oid = f.relnamespace
       WHERE c.conrelid = t.oid AND c.contype = 'f'), '[]'),
    'columns', (SELECT json_agg(json_build_object(
         'name', a.attname, 'type', format_type(a.atttypid, -1), 'nullable', NOT a.attnotnull,
         'hasDefault', (a.atthasdef AND a.attgenerated = '') OR a.attidentity <> '',
         'generated', a.attgenerated <> '' OR a.attidentity = 'a',
         'options', (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)
            FROM pg_enum e WHERE e.enumtypid = a.atttypid)) ORDER BY a.attnum)
       FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped)
  )::text AS info
  FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE t.relkind IN ('r', 'p', 'f') AND NOT t.relispartition
    AND n.nspname !~ '^pg_' AND n.nspname NOT IN ('information_schema', 'unchained')
  ORDER BY n.nspname, t.relname`;

type Found = Omit<TableInfo, "columns"> & {
  columns: (Omit<ColumnInfo, "kind" | "options"> & { options: string[] | null })[] | null;
};

/**
 * Describes every table the connection's user can find, without needing an app definition. Leaves
 * out system tables, views and Unchained's own tables. Reads no rows of data.
 */
export async function readSchema(db: Db): Promise<TableInfo[]> {
  const rows = await db.read((tx) => tx.query<{ info: string }>(TABLES));
  return rows.map(({ info }) => {
    const t = JSON.parse(info) as Found;
    const columns = (t.columns ?? []).map(({ options, ...c }) => ({
      ...c,
      kind: kindOf(c.type, !!options),
      ...(options ? { options } : {}),
    }));
    return { ...t, columns };
  });
}
