import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Filters } from "../../src/core/filters.ts";
import { DatabaseError } from "../../src/db/errors.ts";
import { limited } from "../../src/db/mysql/limit.ts";
import { type Db, mysql, readSchema, resource } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { add, column, everyDatabase } from "./databases.ts";

/** What only MySQL and MariaDB do, and would make them less safe if it got through. */
everyDatabase(
  (target) => {
    let t: TestApp;
    let db: Db;
    const open = (table: string, columns: string[], more: object = {}) =>
      resource({
        ...{ label: table, table, title: columns[0] as string, columns, read: ["manager"] },
        ...{ create: { fields: columns, access: ["manager"] } },
        edit: { fields: columns, access: ["manager"] },
        ...more,
      });
    beforeAll(async () => {
      db = target.db;
      await db.write(async (tx) => {
        await tx.query("SET SESSION sql_mode = ''");
        for (const statement of [
          `CREATE TABLE odds (id bigint unsigned PRIMARY KEY, name varchar(20), small tinyint,
             year year, flag bit(1), bits bit(12), ratio float, clock time(3), tags set('a', 'b'),
             level enum('1', '3', '2', 'it''s \\\\ "q"'), day date NOT NULL, at timestamp NULL,
             raw varbinary(8), old varchar(20) CHARACTER SET latin1 COLLATE latin1_swedish_ci)`,
          "INSERT INTO odds (id, name, day, level) VALUES (1, 'zero', '0000-00-00', '2')",
          "INSERT INTO odds (id, name, day) VALUES (2, 'partial', '2026-00-00')",
          "INSERT INTO odds (id, name, day) VALUES (18446744073709551615, 'last', '2026-01-01')",
          "CREATE TABLE things (id char(36) PRIMARY KEY DEFAULT (uuid()), name varchar(20))",
          "CREATE TABLE raw_keys (id binary(16) PRIMARY KEY, name varchar(20))",
          "CREATE TABLE unsafe (id int PRIMARY KEY AUTO_INCREMENT, name text) ENGINE = MyISAM",
          "CREATE TABLE computed (id char(36) PRIMARY KEY DEFAULT (concat('a', uuid())), name text)",
          `CREATE TABLE coded (code varchar(20) UNIQUE, name varchar(20),
             id int PRIMARY KEY AUTO_INCREMENT)`,
        ]) {
          await tx.query(statement);
        }
      });
      const names = ["name", "small", "year", "flag", "bits", "ratio", "clock", "tags"];
      const odds = open("odds", ["id", ...names, "level", "day", "at", "raw", "old"], {
        edit: {
          fields: [...names, "level", "day", "at", "raw", "old"],
          access: ["manager"],
        },
      });
      t = await app(db, (def) => ({
        ...def,
        resources: {
          ...{ ...def.resources, odds, things: open("things", ["name"]) },
          raw_keys: open("raw_keys", ["id", "name"], { edit: undefined }),
        },
      }));
    }, 60_000);
    afterAll(() => t?.system.close());

    const read = async (id: string) => (await t.kernel.records.get(t.manager, "odds", id)).values;
    const list = async (filters: Filters) =>
      (await t.kernel.records.list(t.manager, "odds", { filters, sort: "id" })).rows.map(
        (r) => r.values.name,
      );
    const edit = async (id: string, input: object) =>
      t.kernel.actions.run(t.manager, "odds", id, "edit", {
        ...{ input, reason: "Checked against the original" },
        version: (await t.kernel.records.get(t.manager, "odds", id)).version,
      });

    test("large unsigned keys are exact, and ones out of range aren't moved to it", async () => {
      const last = "18446744073709551615";
      expect((await read(last)).name).toBe("last");
      expect(await list({ id: { gt: "18446744073709551614" } })).toEqual(["last"]);
      for (const id of ["18446744073709551616", "-1", "9223372036854775807"]) {
        await expect(read(id)).rejects.toMatchObject({
          code: expect.stringMatching(/invalid|not_found/),
        });
      }
    });

    test("zero dates count as empty and don't stop a record from being read or edited", async () => {
      expect((await read("1")).day).toBe(null);
      expect(await list({ day: { empty: true } })).toEqual(["zero", "partial"]);
      expect(await list({ day: { filled: true } })).toEqual(["last"]);
      expect(await list({ day: { lt: "2030-01-01" } })).toEqual(["last"]);
      await edit("1", { small: "5" });
      expect(await read("1")).toMatchObject({ small: 5, day: null });
      await expect(edit("1", { day: "0000-00-00" })).rejects.toMatchObject({ code: "invalid" });
      const q = { measure: "count", groupBy: "day", interval: "day" } as const;
      const { rows } = await t.kernel.records.aggregate(t.manager, "odds", q);
      expect(rows.map((r) => r.group).toSorted()).toEqual(["2026-01-01", null]);
    });

    test("values are refused where the server would change them", async () => {
      for (const input of [
        ...[
          { small: "128" },
          { small: "-129" },
          { year: "26" },
          { year: "2156" },
          { bits: "4096" },
        ],
        ...[{ name: "x".repeat(21) }, { clock: "25 o'clock" }, { tags: "a,c" }, { raw: "zz" }],
        ...[{ raw: "00".repeat(9) }, { level: "4" }, { old: "日本" }, { ratio: "1".repeat(50) }],
      ]) {
        const change = edit("2", input);
        await expect(change, JSON.stringify(input)).rejects.toMatchObject({ code: "invalid" });
      }
    });

    test("every other type makes the round trip", async () => {
      const values = {
        ...{ small: "-128", year: "2026", flag: true, bits: "4095", ratio: "0.1" },
        ...{ clock: "10:11:12.500", tags: "a,b", level: "1", raw: "00ff", old: "é" },
        at: "2026-02-03T04:05:06Z",
      };
      await edit("2", values);
      expect(await read("2")).toMatchObject({
        ...{ ...values, small: -128, year: 2026, ratio: 0.1 },
        at: "2026-02-03T04:05:06+00:00",
      });
      const found = { ...values, flag: "true", at: "2026-02-03T05:05:06+01:00" };
      for (const [name, value] of Object.entries(found)) {
        expect(await list({ [name]: value }), name).toEqual(["partial"]);
      }
      expect(await list({ old: "e" })).toEqual([]);
      expect(await list({ level: { in: ["2"] } })).toEqual(["zero"]);
    });

    test("choices are read with their quotes and in order", async () => {
      const [odds] = (await readSchema(db)).filter((x) => x.name === "odds");
      expect(column(odds, "level")?.options).toEqual(["1", "3", "2", `it's \\ "q"`]);
      expect(column(odds, "id")).toMatchObject({ type: "bigint unsigned", kind: "number" });
      expect(odds?.primaryKey).toEqual(["id"]);
    });

    test("keys made by the database come back", async () => {
      const id = await t.create(t.manager, "things", { name: "One" });
      expect(id).toMatch(/^[0-9a-f]{8}-/);
      const row = await t.kernel.records.get(t.manager, "things", id);
      expect(row.values).toEqual({ id, name: "One" });
      const key = "00112233445566778899aabbccddeeff";
      expect(await t.create(t.manager, "raw_keys", { id: key, name: "Two" })).toBe(key);
      expect((await t.kernel.records.get(t.manager, "raw_keys", key)).id).toBe(key);
      const short = t.kernel.records.get(t.manager, "raw_keys", "0011");
      await expect(short).rejects.toMatchObject({ code: "not_found" });
    });

    test("tables that can't be changed safely are refused at startup", async () => {
      const start = (table: string, more?: object) =>
        app(db, (def) => ({
          ...def,
          resources: { x: open(table, ["name"], more) },
          endpoints: {},
        }));
      await expect(start("unsafe")).rejects.toThrow("tables with transactions");
      await expect(start("computed")).rejects.toThrow("add it to create.fields");
      await expect(start("coded", { primaryKey: "code" })).rejects.toThrow("create.fields");
      const readOnly = await start("unsafe", { create: undefined, edit: undefined });
      await readOnly.system.close();
    });

    test("a statement that takes too long is stopped", async () => {
      const started = performance.now();
      const sql = new SQL(target.url, { max: 1 });
      const [row] = await sql`SELECT CAST(CONNECTION_ID() AS CHAR) AS id`;
      const slow = limited(
        target.url,
        row.id,
        async () => sql`SELECT BENCHMARK(2000000000, SHA2('x', 512))`,
        200,
      );
      await expect(slow).rejects.toThrow();
      expect(performance.now() - started).toBeLessThan(5000);
      expect(await sql`SELECT 1 AS one`).toHaveLength(1);
      await sql.close();
    });

    test("a server that allows cut off values doesn't get to do so", async () => {
      await db.write((tx) => tx.query("SET SESSION sql_mode = ''"));
      for (let i = 0; i < 12; i++) {
        const row = { id: 50 + i, name: "x".repeat(30), day: "2026-01-01" };
        const e = await add(db, "odds", [row]).catch((e) => e);
        expect(e).toBeInstanceOf(DatabaseError);
        expect(e.problem).toBe("format");
      }
    });
  },
  ["MySQL", "MariaDB"],
);

describe("the address", () => {
  test("needs a database", () => {
    expect(() => mysql("mysql://root@localhost")).toThrow("name of a database");
  });
});
