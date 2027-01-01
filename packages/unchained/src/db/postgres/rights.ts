import type { Rights } from "../rights.ts";
import type { Tx } from "../types.ts";

/** See Dialect.rights. */
export async function postgresRights(tx: Tx): Promise<Rights> {
  const found = await tx.query<{
    schema: string;
    name: string;
    reads: boolean;
    writes: boolean;
    all: boolean;
  }>(
    `SELECT s.nspname::text AS schema, t.relname::text AS name,
       has_schema_privilege(s.oid, 'USAGE') AND has_table_privilege(t.oid, 'SELECT') AS reads,
       has_table_privilege(t.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') AS writes,
       (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS "all"
     FROM pg_class t JOIN pg_namespace s ON s.oid = t.relnamespace
     WHERE t.relkind IN ('r', 'p', 'f', 'v', 'm') AND s.nspname <> 'information_schema' AND s.nspname !~ '^pg_'`,
  );
  const readable = new Set(
    found.filter((t) => t.reads).map((t) => JSON.stringify([t.schema, t.name])),
  );
  return {
    level: found[0]?.all ? "everything" : found.some((t) => t.writes) ? "write" : "read",
    canRead: (t) => readable.has(JSON.stringify([t.schema, t.name])),
  };
}
