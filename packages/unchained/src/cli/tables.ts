import type { ColumnInfo, TableInfo } from "../db/inspect.ts";
import { words } from "./names.ts";
import { holdsSecrets, sensitivity } from "./sensitive.ts";

/** How many tables are chosen for you. More would be a menu nobody can read. */
const PRESELECT = 20;

/** Tables that frameworks keep for themselves. */
const BOOKKEEPING =
  /^(schema_migrations?|ar_internal_metadata|_prisma_migrations|_*drizzle_migrations|(knex|django|typeorm|doctrine|kysely|phinx|umzug|mikro_orm)_(migrations?|content_type|admin_log|session|site|metadata)(_versions|_lock)?|knex_migrations_lock|migrations?|migration_versions|auth_(permission|group|group_permissions|user_user_permissions)|alembic_version|flyway_schema_history|databasechangelog(lock)?|goose_db_version|sequelize(meta|data)|__efmigrationshistory|spatial_ref_sys|geography_columns|geometry_columns|(good|solid|oban|delayed|failed|river|que|graphile)_.*(jobs?|queue.*|executions?|batch.*|leader|peers|cable.*|cache.*|semaphores|pauses|processes|recurring.*)|jobs|job_batches|cache|cache_locks|active_storage_.*|telescope_.*|pulse_.*|celery_.*|hypopg.*|pg_stat_.*)$/;
const BOOKKEEPING_SCHEMA =
  /^(unchained|drizzle|graphile_.*|pgboss|hangfire|cron|partman|topology|tiger.*|extensions|realtime|_realtime|vault|storage|pgsodium.*|supabase_.*|_timescaledb_.*|timescaledb_.*|net|hdb_catalog|neon_auth|repack)$/;

/** The table's name as the app's definition writes it. */
export const tableName = (t: Pick<TableInfo, "schema" | "name">): string =>
  t.schema === "public" || !t.schema ? t.name : `${t.schema}.${t.name}`;

export interface Candidate {
  table: TableInfo;
  name: string;
  /** Why this table can't be used, if it can't. */
  problem: string | null;
  /** Something to know before choosing it. */
  note: string | null;
  selected: boolean;
}

/** These names would collide with how rows are read, so their values can't be trusted. */
export const unusable = (c: ColumnInfo): boolean => ["__proto__", "$version"].includes(c.name);

function problemWith(t: TableInfo): string | null {
  const [key, ...more] = t.primaryKey;
  if (!key) return "it has no primary key";
  if (more.length) return `its key has ${t.primaryKey.length} columns, and only one is supported`;
  if (t.name.includes(".") || t.schema.includes(".")) return "there is a dot in its name";
  const column = t.columns.find((c) => c.name === key);
  if (!column || unusable(column)) return "its key has a reserved name";
  // A record's key is in its address and in the audit log, so it can't be hidden.
  if (sensitivity(column)) return "its key looks like a secret or personal data";
  return null;
}

/** How much a table has to do with the others, and then how many rows it has. */
function importance(t: TableInfo, all: TableInfo[]): number {
  const pointsHere = all.filter((o) => o !== t && o.foreignKeys.some((f) => pointsTo(f, o, t)));
  return pointsHere.length * 2 + t.foreignKeys.length * 2 + Math.log10((t.estimatedRows ?? 0) + 1);
}

/** Whether a foreign key of `from` leads to `to`. */
export function pointsTo(
  key: TableInfo["foreignKeys"][number],
  from: TableInfo,
  to: TableInfo,
): boolean {
  return key.table === (from.schema === to.schema ? to.name : `${to.schema}.${to.name}`);
}

/** Every table with what we think of it. The ones worth starting with come first. */
export function candidates(tables: TableInfo[]): Candidate[] {
  const rated = tables.map((table) => {
    const problem = problemWith(table);
    const own =
      BOOKKEEPING.test(table.name.toLowerCase()) ||
      BOOKKEEPING_SCHEMA.test(table.schema.toLowerCase());
    const note = own ? "kept by a framework" : holdsSecrets(table.name) ? "holds secrets" : null;
    return { table, name: tableName(table), problem, note, rank: importance(table, tables) };
  });
  const group = (c: (typeof rated)[number]) => (c.problem ? 2 : c.note ? 1 : 0);
  return rated
    .toSorted((a, b) => group(a) - group(b) || b.rank - a.rank || a.name.localeCompare(b.name))
    .map(({ rank: _, ...c }, i) => ({ ...c, selected: !c.problem && !c.note && i < PRESELECT }));
}

/** Finds a table by the name someone typed: exact first, then however it is written. */
export function findTable(all: Candidate[], typed: string): Candidate[] {
  const exact = all.filter(
    (c) => c.name === typed || `${c.table.schema}.${c.table.name}` === typed,
  );
  if (exact.length) return exact;
  const loose = words(typed).join(" ");
  return all.filter((c) => c.table.name === typed || (loose && words(c.name).join(" ") === loose));
}
