import type { TableInfo } from "../db/inspect.ts";
import type { Db } from "../db/types.ts";

const OWN = `t.relkind IN ('r', 'p', 'f') AND s.nspname <> 'information_schema'
  AND s.nspname !~ '^pg_'`;

export interface Rights {
  /** What the database user may do: run everything, change some table, or only read. */
  level: "everything" | "write" | "read";
  canRead: (t: TableInfo) => boolean;
}

/** What the database user may do. Asks the database, and tries nothing out. */
export async function readRights(db: Db): Promise<Rights> {
  const found = await db.read((tx) =>
    tx.query<{ schema: string; name: string; reads: boolean; writes: boolean; all: boolean }>(
      `SELECT s.nspname::text AS schema, t.relname::text AS name,
         has_schema_privilege(s.oid, 'USAGE') AND has_table_privilege(t.oid, 'SELECT') AS reads,
         has_table_privilege(t.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') AS writes,
         (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS "all"
       FROM pg_class t JOIN pg_namespace s ON s.oid = t.relnamespace WHERE ${OWN}`,
    ),
  );
  const readable = new Set(
    found.filter((t) => t.reads).map((t) => JSON.stringify([t.schema, t.name])),
  );
  return {
    level: found[0]?.all ? "everything" : found.some((t) => t.writes) ? "write" : "read",
    canRead: (t) => readable.has(JSON.stringify([t.schema, t.name])),
  };
}
