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
  /** The choices of an enum, in the order the database sorts them, or of a check on the column. */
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

/**
 * Describes every table the connection's user can find, without needing an app definition. Leaves
 * out system tables, views and Unchained's own tables. Reads no rows of data.
 */
export const readSchema = (db: Db): Promise<TableInfo[]> => db.read((tx) => tx.dialect.tables(tx));
