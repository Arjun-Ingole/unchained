import type { ColumnInfo } from "../db/inspect.ts";
import type { Db } from "../db/types.ts";

export interface Column extends ColumnInfo {
  label: string;
  /** NOT NULL and nothing in the database fills it in. */
  required: boolean;
  primary: boolean;
  sensitive: boolean;
}

export const humanize = (s: string) =>
  s
    .replace(/_/g, " ")
    .replace(/\bid\b/g, "ID")
    .replace(/^./, (c) => c.toUpperCase());

/** Reads a table's columns from the database. Empty if the table doesn't exist. */
export async function loadColumns(
  conn: Db,
  path: string[],
  sensitive: Record<string, unknown> = {},
): Promise<Map<string, Column>> {
  const [table] = await conn.read((tx) => tx.dialect.tables(tx, path));
  const { columns = [], primaryKey = [] } = table ?? {};
  return new Map(
    columns.map((c) => {
      const column: Column = {
        ...c,
        label: humanize(c.name),
        required: !c.nullable && !c.hasDefault && !c.generated,
        primary: primaryKey.length === 1 && primaryKey[0] === c.name,
        sensitive: Object.hasOwn(sensitive, c.name),
      };
      return [c.name, column];
    }),
  );
}
