import type { TableInfo } from "./inspect.ts";
import type { Db } from "./types.ts";

export interface Rights {
  /**
   * What the connection's user may do: run everything, change some table, or only read. Null for
   * a database without users.
   */
  level: "everything" | "write" | "read" | null;
  /** Whether it may read this table, one of those readSchema() found. */
  canRead: (t: TableInfo) => boolean;
}

/** What the connection's user may do. Asks the database, and tries nothing out. */
export const readRights = (db: Db): Promise<Rights> => db.read((tx) => tx.dialect.rights(tx));
