import type { Db } from "../db/types.ts";

export interface Column {
  name: string;
  label: string;
  /** The type without its length or precision: a cast to varchar(3) would silently cut values. */
  pgType: string;
  kind: "text" | "number" | "boolean" | "date" | "datetime" | "enum" | "json";
  nullable: boolean;
  /** NOT NULL and nothing in the database fills it in. */
  required: boolean;
  /** Always set by the database, so it can't be written. */
  generated: boolean;
  primary: boolean;
  options?: string[];
  sensitive: boolean;
}

export const humanize = (s: string) =>
  s
    .replace(/_/g, " ")
    .replace(/\bid\b/g, "ID")
    .replace(/^./, (c) => c.toUpperCase());

function kindOf(type: string, isEnum: boolean): Column["kind"] {
  if (isEnum) return "enum";
  if (type === "boolean") return "boolean";
  if (type === "date") return "date";
  if (type.startsWith("timestamp") && !type.endsWith("[]")) return "datetime";
  if (/^(smallint|integer|bigint|numeric|real|double precision)$/.test(type)) return "number";
  if (type === "json" || type === "jsonb") return "json";
  return "text";
}

/** Reads a table's columns from the database. Empty if the table doesn't exist. */
export async function loadColumns(
  conn: Db,
  tableSql: string,
  sensitive: Record<string, unknown> = {},
): Promise<Map<string, Column>> {
  const found = await conn.read((tx) =>
    tx.query<{
      name: string;
      type: string;
      nullable: boolean;
      filled: boolean;
      generated: boolean;
      pk: boolean;
      options: string | null;
    }>(
      `SELECT a.attname::text AS name, format_type(a.atttypid, -1) AS type,
         NOT a.attnotnull AS nullable,
         a.atthasdef OR a.attidentity <> '' AS filled,
         a.attgenerated <> '' OR a.attidentity = 'a' AS generated,
         COALESCE(a.attnum = ANY(i.indkey::int2[]) AND i.indnkeyatts = 1, false) AS pk,
         (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)::text
            FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS options
       FROM pg_attribute a
       LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary
       WHERE a.attrelid = to_regclass($1::text) AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY a.attnum`,
      [tableSql],
    ),
  );
  return new Map(
    found.map((c) => {
      const options = c.options ? (JSON.parse(c.options) as string[]) : undefined;
      const column: Column = {
        name: c.name,
        label: humanize(c.name),
        pgType: c.type,
        kind: kindOf(c.type, !!options),
        nullable: c.nullable,
        required: !c.nullable && !c.filled,
        generated: c.generated,
        primary: c.pk,
        ...(options ? { options } : {}),
        sensitive: Object.hasOwn(sensitive, c.name),
      };
      return [c.name, column];
    }),
  );
}
