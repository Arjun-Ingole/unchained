import manifest from "../../package.json";
import type { Db, Tx } from "../db/types.ts";
import { MIGRATIONS, type Migration } from "./migrations/index.ts";

/** Nobody else migrates while this is held. See "Locks" in docs/ARCHITECTURE.md. */
const LOCK = "SELECT pg_advisory_xact_lock(7283913)";

/** A migration that ran, and the version of Unchained that ran it. */
export interface Applied {
  name: string;
  version: string;
  at: string;
}
export interface StoreVersion {
  applied: Applied[];
  /** In the order they will run. */
  pending: Migration[];
  /** Applied by a newer version of Unchained: this one doesn't know them. */
  unknown: Applied[];
}

async function versionIn(tx: Tx, known: readonly Migration[]): Promise<StoreVersion> {
  const [found] = await tx.query<{ yes: boolean }>(
    "SELECT to_regclass('unchained.migrations') IS NOT NULL AS yes",
  );
  const applied = found?.yes
    ? await tx.query<Applied>(
        `SELECT name, version, to_json(at)#>>'{}' AS at FROM unchained.migrations
         ORDER BY migrations.place`,
      )
    : [];
  const names = new Set(known.map((m) => m.name));
  const done = new Set(applied.map((a) => a.name));
  return {
    applied,
    pending: known.filter((m) => !done.has(m.name)),
    unknown: applied.filter((a) => !names.has(a.name)),
  };
}

/** What has run on a system database and what hasn't. Changes nothing. */
export const storeVersion = (db: Db, known = MIGRATIONS): Promise<StoreVersion> =>
  db.read((tx) => versionIn(tx, known));

/** Why this version may not use a system database, or null if it may. */
export function tooNew({ unknown }: StoreVersion): string | null {
  const last = unknown.at(-1);
  if (!last) return null;
  const names = unknown.map((u) => u.name).join(", ");
  return `The system database was upgraded by a newer Unchained (${last.version}; this is ${manifest.version}), which added: ${names}. Start the newer version, or restore the backup from before the upgrade. Nothing was changed.`;
}

/** Runs the next migration. Returns its name, or null if there is nothing left to do. */
function next(db: Db, known: readonly Migration[]): Promise<string | null> {
  return db.write(async (tx) => {
    // Waiting for another server and rewriting a large table both take longer than a request may.
    await tx.query(`SELECT set_config('statement_timeout', '0', true),
      set_config('lock_timeout', '30min', true)`);
    await tx.query(LOCK);
    // From here on, waiting for a table would also hold up everyone who uses it after us.
    await tx.query("SELECT set_config('lock_timeout', '15s', true)");
    const now = await versionIn(tx, known);
    const refused = tooNew(now);
    if (refused) throw new Error(refused);
    const [migration] = now.pending;
    if (!migration) return null;
    if (!now.applied.length) {
      await tx.query("CREATE SCHEMA IF NOT EXISTS unchained");
      await tx.query(`CREATE TABLE IF NOT EXISTS unchained.migrations (
        place integer GENERATED ALWAYS AS IDENTITY, name text PRIMARY KEY, version text NOT NULL,
        at timestamptz NOT NULL DEFAULT now())`);
    }
    for (const statement of migration.statements) await tx.query(statement);
    await tx.query("INSERT INTO unchained.migrations (name, version) VALUES ($1, $2)", [
      migration.name,
      manifest.version,
    ]);
    return migration.name;
  });
}

/**
 * Brings a system database up to date and returns what ran. Each migration has a transaction of
 * its own, so one that fails leaves those before it in place and itself undone. Several servers
 * can do this at once: one works, the others wait and find it done.
 */
export async function migrate(db: Db, known = MIGRATIONS): Promise<string[]> {
  const now = await storeVersion(db, known);
  const refused = tooNew(now);
  if (refused) throw new Error(refused);
  const ran: string[] = [];
  // Without anything to do nothing is written, so this needs no right to create tables.
  if (!now.pending.length) return ran;
  for (;;) {
    const name = await next(db, known);
    if (!name) return ran;
    ran.push(name);
  }
}
