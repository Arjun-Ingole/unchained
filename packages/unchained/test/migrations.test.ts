import { afterAll, describe, expect, test } from "bun:test";
import { pglite } from "../src/db/pglite.ts";
import { type Db, postgres } from "../src/index.ts";
import { Store } from "../src/store/index.ts";
import { migrate, storeVersion } from "../src/store/migrate.ts";
import { MIGRATIONS, type Migration } from "../src/store/migrations/index.ts";
import { emptyDatabase } from "./empty-database.ts";
import { SERVERS, temporaryDatabase } from "./servers.ts";
import { SECRET } from "./setup.ts";

const ALL = MIGRATIONS.map((m) => m.name);
const later = (name: string, ...statements: string[]): Migration => ({ name, statements });
const notes = later("notes", "CREATE TABLE unchained.notes (id text PRIMARY KEY)");
const colors = later("colors", "ALTER TABLE unchained.notes ADD COLUMN color text");
const broken = later("broken", "CREATE TABLE unchained.half (id text)", "SELECT nonsense");

const tables = (db: Db) =>
  db.read(async (tx) => {
    const rows = await tx.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'unchained'",
    );
    return rows.map((r) => r.name);
  });
const ran = async (db: Db) => (await storeVersion(db)).applied.map((a) => a.name);

test("every migration has a name of its own", () => {
  expect(new Set(ALL).size).toBe(ALL.length);
  expect(ALL[0]).toBe("first");
});

test("an empty database gets every migration once, in order", async () => {
  const db = pglite(await emptyDatabase());
  expect(await storeVersion(db)).toMatchObject({ applied: [], unknown: [] });
  // Looking doesn't make anything.
  expect(await tables(db)).toEqual([]);
  expect(await migrate(db, [...MIGRATIONS, notes, colors])).toEqual([...ALL, "notes", "colors"]);
  // Creating a table twice would fail, so these really didn't run again.
  expect(await migrate(db, [...MIGRATIONS, notes, colors])).toEqual([]);
  expect(await ran(db)).toEqual([...ALL, "notes", "colors"]);
});

test("one that fails is undone, those before it stay, and it runs again once repaired", async () => {
  const db = pglite(await emptyDatabase());
  await expect(migrate(db, [...MIGRATIONS, notes, broken, colors])).rejects.toThrow("nonsense");
  expect(await ran(db)).toEqual([...ALL, "notes"]);
  expect(await tables(db)).toContain("notes");
  expect(await tables(db)).not.toContain("half");
  const repaired = later("broken", "CREATE TABLE unchained.half (id text)");
  expect(await migrate(db, [...MIGRATIONS, notes, repaired, colors])).toEqual(["broken", "colors"]);
});

test("one that arrives before another that already ran still runs", async () => {
  // As when two branches each add one, and a developer's database has seen only the second.
  const db = pglite(await emptyDatabase());
  await migrate(db, [...MIGRATIONS, notes]);
  const other = later("other", "CREATE TABLE unchained.other (id text)");
  expect(await migrate(db, [...MIGRATIONS, other, notes])).toEqual(["other"]);
});

test("an older server doesn't start on a newer store, and changes nothing", async () => {
  const db = pglite(await emptyDatabase());
  await migrate(db, [...MIGRATIONS, notes]);
  const refusal = /upgraded by a newer Unchained.*added: notes\..*restore the backup/;
  await expect(Store.open(db, SECRET)).rejects.toThrow(refusal);
  // Not even if it has something to add itself.
  await expect(migrate(db, [...MIGRATIONS, broken])).rejects.toThrow(refusal);
  expect(await ran(db)).toEqual([...ALL, "notes"]);
});

describe.skipIf(!SERVERS.Postgres)("on a full Postgres server", () => {
  const ends: (() => Promise<unknown>)[] = [];
  afterAll(async () => {
    for (const end of ends.reverse()) await end();
  });
  const connect = (url: string) => {
    const db = postgres(url, { max: 2 });
    ends.push(() => db.close());
    return db;
  };
  const fresh = async () => {
    const made = await temporaryDatabase("Postgres");
    ends.push(made.drop);
    return made.url;
  };

  test("servers that start together run each migration once between them", async () => {
    const url = await fresh();
    // Longer than a request may wait for a lock, which the others have to outlast.
    const slow = later("slow", "CREATE TABLE unchained.slow (id text)", "SELECT pg_sleep(3.5)");
    const known = [...MIGRATIONS, slow, notes, colors];
    const each = await Promise.all(Array.from({ length: 5 }, () => migrate(connect(url), known)));
    expect(each.flat().sort()).toEqual([...ALL, "slow", "notes", "colors"].sort());
  });

  test("a store that is up to date needs no right to make tables", async () => {
    const url = await fresh();
    const db = connect(url);
    await migrate(db);
    const user = `limited_${crypto.randomUUID().slice(0, 8)}`;
    await db.write(async (tx) => {
      await tx.query(`CREATE ROLE ${user} LOGIN PASSWORD 'limited'`);
      await tx.query(`GRANT USAGE ON SCHEMA unchained TO ${user}`);
      await tx.query(`GRANT SELECT ON ALL TABLES IN SCHEMA unchained TO ${user}`);
    });
    ends.push(() =>
      db.write(async (tx) => {
        await tx.query(`DROP OWNED BY ${user}`);
        await tx.query(`DROP ROLE ${user}`);
      }),
    );
    const own = new URL(url);
    own.username = user;
    own.password = "limited";
    const limited = connect(own.href);
    expect(await migrate(limited)).toEqual([]);
    await expect(migrate(limited, [...MIGRATIONS, notes])).rejects.toThrow("permission denied");
  });
});
