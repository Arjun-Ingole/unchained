import { choicesIn, withChoices } from "../checks.ts";
import type { ColumnInfo, Kind, TableInfo } from "../inspect.ts";
import type { Tx } from "../types.ts";

/** What a Postgres type is to the interface and the filters. */
function kindOf(type: string, isEnum: boolean): Kind {
  if (type.endsWith("[]")) return "list";
  if (isEnum) return "enum";
  if (type === "boolean") return "boolean";
  if (type === "date") return "date";
  if (type.startsWith("timestamp")) return "datetime";
  if (/^(smallint|integer|bigint|numeric|real|double precision)$/.test(type)) return "number";
  if (type === "json" || type === "jsonb") return "json";
  return "text";
}

/** Lists of these can be edited. Others, such as dates, would need a control of their own. */
function itemsOf(list: string, isEnum: boolean): ColumnInfo["items"] {
  const type = list.slice(0, -2);
  if (isEnum) return "enum";
  if (kindOf(type, false) === "number") return "number";
  return /^(text|character varying|uuid|citext)$/.test(type) ? "text" : null;
}

/** Key columns in the order of the key, as a JSON list. */
const names = (table: string, numbers: string) =>
  `(SELECT json_agg(a.attname ORDER BY k.n) FROM unnest(${numbers}::int2[]) WITH ORDINALITY k(num, n)
     JOIN pg_attribute a ON a.attrelid = ${table} AND a.attnum = k.num)`;

const TABLES = `
  SELECT json_build_object(
    'schema', n.nspname, 'name', t.relname, 'view', t.relkind IN ('v', 'm'),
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
    'checks', COALESCE((SELECT json_agg(pg_get_expr(c.conbin, c.conrelid) ORDER BY c.conname)
       FROM pg_constraint c WHERE c.conrelid = t.oid AND c.contype = 'c'), '[]'),
    'columns', (SELECT json_agg(json_build_object(
         'name', a.attname, 'type', format_type(a.atttypid, -1), 'nullable', NOT a.attnotnull,
         'hasDefault', (a.atthasdef AND a.attgenerated = '') OR a.attidentity <> '',
         'length', CASE WHEN a.atttypid IN ('varchar'::regtype, 'bpchar'::regtype)
           AND a.atttypmod > 4 THEN a.atttypmod - 4 END,
         'scale', CASE
           WHEN a.atttypid = 'numeric'::regtype AND a.atttypmod > 4
             THEN (((a.atttypmod - 4) & 2047) # 1024) - 1024
           WHEN a.atttypid IN ('timestamp'::regtype, 'timestamptz'::regtype)
             THEN CASE WHEN a.atttypmod < 0 THEN 6 ELSE a.atttypmod END END,
         'generated', a.attgenerated <> '' OR a.attidentity = 'a',
         'options', (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)
            FROM pg_enum e WHERE e.enumtypid = a.atttypid OR e.enumtypid =
              (SELECT y.typelem FROM pg_type y WHERE y.oid = a.atttypid AND y.typcategory = 'A')))
         ORDER BY a.attnum)
       FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped)
  )::text AS info
  FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE `;
const ALL = `t.relkind IN ('r', 'p', 'f', 'v', 'm') AND NOT t.relispartition
    AND n.nspname !~ '^pg_' AND n.nspname NOT IN ('information_schema', 'unchained')
  ORDER BY n.nspname, t.relname`;

type Found = Omit<TableInfo, "columns" | "view"> & {
  view: boolean;
  columns:
    | (Omit<ColumnInfo, "kind" | "options" | "length" | "scale"> & {
        options: string[] | null;
        length: number | null;
        scale: number | null;
      })[]
    | null;
  checks: string[];
};

/** Every table, or only the one with this quoted name, which may also be a view. */
export async function postgresTables(tx: Tx, only?: string): Promise<TableInfo[]> {
  const rows = await tx.query<{ info: string }>(
    TABLES + (only ? "t.oid = to_regclass($1::text)" : ALL),
    only ? [only] : [],
  );
  return rows.map(({ info }) => {
    const { checks, view, ...t } = JSON.parse(info) as Found;
    const columns = (t.columns ?? []).map(({ options, length, scale, ...c }) => ({
      ...c,
      kind: kindOf(c.type, !!options),
      ...(options ? { options } : {}),
      ...(length ? { length } : {}),
      ...(scale !== null ? { scale } : {}),
      ...(c.type.endsWith("[]") ? { items: itemsOf(c.type, !!options) } : {}),
    }));
    return {
      ...t,
      ...(view ? { view } : {}),
      columns: withChoices(
        columns,
        checks.flatMap((c) => choicesIn(c)),
      ),
    };
  });
}
