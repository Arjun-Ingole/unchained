import type { Db } from "./types.ts";

export type Kind = "text" | "number" | "boolean" | "date" | "datetime" | "enum" | "json" | "list";

/** What the items of a list are, or null for a kind of list that can only be read. */
type Items = "text" | "number" | "enum" | null;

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
  /** The choices of an enum, in the order the database sorts them, or of a check on the column. */
  options?: string[];
  /** Only for a list. */
  items?: Items;
  /** How many characters fit, for text with a limit. */
  length?: number;
  /**
   * How many decimals the column keeps of a number or of a second. The database rounds away the
   * rest. Left out where it keeps all, or refuses what it can't.
   */
  scale?: number;
  /** What to select instead of a column with this name. */
  expression?: string;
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
  /** Set for a view, which has no keys and can only be read. */
  view?: true;
  /** Empty without a primary key, and several columns for a composite one. */
  primaryKey: string[];
  foreignKeys: ForeignKey[];
  /** From the database's statistics, so it can be outdated. Null when it has none yet. */
  estimatedRows: number | null;
}

/**
 * Describes every table the connection's user can find, without needing an app definition. Leaves
 * out system tables and Unchained's own tables, and views unless asked. Reads no rows of data.
 */
export async function readSchema(db: Db, options: { views?: boolean } = {}): Promise<TableInfo[]> {
  const all = await db.read((tx) => tx.dialect.tables(tx));
  return options.views ? all : all.filter((t) => !t.view);
}
