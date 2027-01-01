import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Filters } from "../../src/core/filters.ts";
import { type Db, readSchema, resource, sqlite } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { column } from "./databases.ts";

/** What only SQLite does: it stores anything anywhere, and locks the whole file. */
describe("SQLite", () => {
  const folder = mkdtempSync(join(tmpdir(), "unchained-"));
  const file = join(folder, "odds.db");
  let db: Db;
  let t: TestApp;
  const open = (table: string, columns: string[], more: object = {}) =>
    resource({
      ...{ label: table, table, title: columns[0] as string, columns, read: ["manager"] },
      ...{ create: { fields: columns, access: ["manager"] } },
      edit: { fields: columns.filter((c) => c !== "id"), access: ["manager"] },
      ...more,
    });

  beforeAll(async () => {
    const raw = new Database(file);
    raw.run(`
      CREATE TABLE odds (id INTEGER PRIMARY KEY, name varchar(8), n int, flag bool, day date,
        at datetime, epoch datetime, amount decimal(10,2), any_number numeric, word string,
        bytes blob, loose);
      INSERT INTO odds (id, name, n, flag, day, at, epoch, loose) VALUES
        (1, 'text', 'abc', 'maybe', 'now', '12:00', 1767323045000, 7),
        (2, 'number', 5, 1, '2026-01-02', '2026-01-02T03:04:05Z', 1767323045001, '7'),
        (3, 'net', '5abc', 0, 2460000, '2026-01-02 03:04:05.1234567', NULL, x'37'),
        (4, 'plain', NULL, NULL, NULL, '2026-01-02 03:04:05', NULL, NULL);
      UPDATE odds SET any_number = x'39' WHERE id = 4;
      CREATE TABLE notes (odd INTEGER REFERENCES odds, body text);
      CREATE VIEW many AS SELECT * FROM odds;
      CREATE TABLE stops (id INTEGER PRIMARY KEY, name text);
      CREATE TRIGGER stop BEFORE UPDATE ON stops WHEN NEW.name = 'stop'
        BEGIN SELECT RAISE(ROLLBACK, 'stopped'); END;
      INSERT INTO stops VALUES (1, 'go');
    `);
    raw.close();
    db = sqlite(file);
    const columns = ["name", "n", "flag", "day", "at", "epoch", "amount", "any_number", "word"];
    t = await app(db, (def) => ({
      ...def,
      endpoints: {},
      resources: { odds: open("odds", [...columns, "bytes", "loose"]) },
    }));
  });
  afterAll(async () => {
    await Promise.all([t?.system.close(), db?.close()]);
    rmSync(folder, { recursive: true });
  });

  const read = async (id: number) =>
    (await t.kernel.records.get(t.manager, "odds", String(id))).values;
  const list = async (filters: Filters) =>
    (await t.kernel.records.list(t.manager, "odds", { filters, sort: "id" })).rows.map((r) => r.id);
  const edit = async (id: number, input: object) =>
    t.kernel.actions.run(t.manager, "odds", String(id), "edit", {
      ...{ input, reason: "Checked against the original" },
      version: (await t.kernel.records.get(t.manager, "odds", String(id))).version,
    });

  test("a path with nothing there is an error, not a new empty database", () => {
    const missing = join(folder, "typo.db");
    expect(() => sqlite(missing)).toThrow("There is no database");
    expect(() => new Database(missing, { readonly: true })).toThrow();
  });

  test("a value of the wrong type is shown as it is and matches nothing else", async () => {
    expect(await read(1)).toMatchObject({ n: "abc", flag: "maybe", loose: "7" });
    expect(await list({ n: "5" })).toEqual(["2"]);
    expect(await list({ n: "0" })).toEqual([]);
    expect(await list({ n: { gt: "1" } })).toEqual(["2"]);
    // To SQLite, bytes are larger than any number.
    expect(await list({ any_number: { gt: "1" } })).toEqual([]);
    expect(await list({ flag: "true" })).toEqual(["2"]);
    // Record 3 holds the byte that the text "7" is made of.
    expect((await read(3)).loose).toBe("37");
    for (const loose of ["7", { in: ["7"] }]) expect(await list({ loose })).toEqual(["1", "2"]);
    expect(await list({ loose: "37" })).toEqual([]);
    const q = { measure: "count", groupBy: "loose", filters: { loose: { filled: true } } } as const;
    const { rows } = await t.kernel.records.aggregate(t.manager, "odds", q);
    expect(rows.map((r) => r.group).toSorted()).toEqual(["37", "7"]);
  });

  test("what isn't a date is empty, also where SQLite would make one of it", async () => {
    expect(await read(1)).toMatchObject({ day: null, at: null });
    expect(await read(3)).toMatchObject({ day: null, at: "2026-01-02T03:04:05.1234567+00:00" });
    expect(await list({ day: { empty: true } })).toEqual(["1", "3", "4"]);
    expect(await list({ day: { gt: "1000-01-01" } })).toEqual(["2"]);
    expect(await list({ at: { gte: "1999-01-01" } })).toEqual(["2", "3", "4"]);
    const q = { measure: "count", groupBy: "day", interval: "week" } as const;
    const { rows } = await t.kernel.records.aggregate(t.manager, "odds", q);
    expect(rows).toEqual([
      { group: null, value: "3" },
      { group: "2025-12-29", value: "1" },
    ]);
  });

  test("one moment is found however it was written, and nothing close to it", async () => {
    for (const at of ["2026-01-02T03:04:05Z", "2026-01-02T05:04:05+02:00"]) {
      expect(await list({ at })).toEqual(["2", "4"]);
    }
    expect(await list({ at: "2026-01-02T03:04:05.123Z" })).toEqual([]);
  });

  test("dates stored as numbers are numbers", async () => {
    const [odds] = (await readSchema(db)).filter((x) => x.name === "odds");
    expect(column(odds, "epoch")).toMatchObject({ type: "datetime", kind: "number" });
    expect(column(odds, "at")?.kind).toBe("datetime");
    expect((await read(1)).epoch).toBe(1767323045000);
    expect(await list({ epoch: "1767323045001" })).toEqual(["2"]);
    await edit(2, { epoch: "1767323045002" });
    expect((await read(2)).epoch).toBe(1767323045002);
  });

  test("what SQLite would round or turn into something else is refused", async () => {
    for (const input of [
      ...[{ amount: "1.234" }, { amount: "123456789.00" }, { any_number: "1234567890123.4567" }],
      ...[
        { word: "007" },
        { word: "1e3" },
        { word: "99999999999999999999" },
        { name: "123456789" },
      ],
      ...[{ bytes: "xyz" }, { n: "9223372036854775808" }],
    ]) {
      const change = edit(4, input);
      await expect(change, JSON.stringify(input)).rejects.toMatchObject({ code: "invalid" });
    }
    await edit(4, { amount: "12.5", any_number: "9007199254740993", word: "7a", bytes: "00FF" });
    expect(await read(4)).toMatchObject({
      ...{ amount: "12.50", any_number: "9007199254740993", word: "7a", bytes: "00ff" },
    });
    expect(await list({ amount: "12.50" })).toEqual(["4"]);
    expect(await list({ any_number: "9007199254740992" })).toEqual([]);
  });

  test("reading can't be made to write, even by lifting the limit", async () => {
    for (const first of ["PRAGMA query_only = OFF", "SELECT 1"]) {
      const write = db.read(async (tx) => {
        await tx.query(first);
        await tx.query("DELETE FROM odds");
      });
      await expect(write).rejects.toThrow("readonly");
    }
    const memory = sqlite(":memory:");
    await memory.write((tx) => tx.query("CREATE TABLE a (b int)"));
    await expect(memory.read((tx) => tx.query("DELETE FROM a"))).rejects.toThrow("readonly");
    for (const off of ["PRAGMA query_only = OFF", "PRAGMA main.query_only(0)"]) {
      const lifted = memory.read(async (tx) => {
        await tx.query(off);
        await tx.query("INSERT INTO a VALUES (2)");
      });
      await expect(lifted).rejects.toThrow("readonly");
    }
    await memory.write((tx) => tx.query("INSERT INTO a VALUES (1)"));
    expect(await memory.read((tx) => tx.query("SELECT b FROM a"))).toEqual([{ b: 1 }]);
    await memory.close();
  });

  test("a second statement is refused instead of ignored", async () => {
    const two = "UPDATE odds SET n = 1 WHERE id = 99; DELETE FROM odds";
    await expect(db.write((tx) => tx.query(two))).rejects.toThrow("one statement");
    const missing = db.write((tx) => tx.query("UPDATE odds SET n = ?", []));
    await expect(missing).rejects.toThrow("takes 1 values");
    expect(await db.read((tx) => tx.query("SELECT 1 AS one;"))).toEqual([{ one: 1 }]);
  });

  test("nothing is saved after the transaction ended early", async () => {
    const end = db.write(async (tx) => {
      await tx.query("COMMIT").catch(() => {});
      await tx.query("DELETE FROM odds");
    });
    await expect(end).rejects.toThrow("ended the transaction");
    const stopped = db.write(async (tx) => {
      await tx.query("UPDATE stops SET name = 'stop'").catch(() => {});
      await tx.query("DELETE FROM odds");
    });
    await expect(stopped).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_TRIGGER" });
    expect(await list({})).toHaveLength(4);
  });

  test("views, and links to nothing, can't be written", async () => {
    const view = app(db, (def) => ({
      ...def,
      ...{ endpoints: {}, resources: { many: open("many", ["name"], { primaryKey: "id" }) } },
    }));
    await expect(view).rejects.toThrow("only ordinary tables");
    const orphan = db.write((tx) => tx.query("INSERT INTO notes VALUES (99, 'x')"));
    await expect(orphan).rejects.toMatchObject({ problem: "constraint" });
    const [notes] = (await readSchema(db)).filter((x) => x.name === "notes");
    expect(notes?.foreignKeys).toEqual([{ columns: ["odd"], table: "odds", references: ["id"] }]);
  });

  test("waits for another program without stopping everything else", async () => {
    const other = new Database(file);
    other.run("BEGIN IMMEDIATE");
    other.run("UPDATE odds SET n = 6 WHERE id = 2");
    let ticks = 0;
    const clock = setInterval(() => ticks++, 10);
    setTimeout(() => other.run("COMMIT"), 300);
    await db.write(async (tx) => {
      expect(await tx.query("SELECT n FROM odds WHERE id = 2")).toEqual([{ n: 6 }]);
    });
    clearInterval(clock);
    expect(ticks).toBeGreaterThan(5);
    other.run("BEGIN IMMEDIATE");
    const stuck = t.kernel.actions.create(t.manager, "odds", {
      ...{ input: { name: "late" }, reason: "While the file is locked" },
    });
    await expect(stuck).rejects.toMatchObject({ code: "unavailable" });
    other.close();
  }, 20_000);

  test("works on a file that keeps a write-ahead log", async () => {
    const raw = new Database(join(folder, "wal.db"));
    raw.run("PRAGMA journal_mode = WAL; CREATE TABLE a (b int);");
    const wal = sqlite(join(folder, "wal.db"));
    const reading = wal.read(async (tx) => {
      const before = await tx.query("SELECT count(*) AS n FROM a");
      await Bun.sleep(50);
      return [before, await tx.query("SELECT count(*) AS n FROM a")];
    });
    await wal.write((tx) => tx.query("INSERT INTO a VALUES (1)"));
    expect(await reading).toEqual([[{ n: 0 }], [{ n: 0 }]]);
    expect(await wal.read((tx) => tx.query("SELECT count(*) AS n FROM a"))).toEqual([{ n: 1 }]);
    await wal.close();
    raw.close();
  });
});
