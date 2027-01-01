import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Human } from "../../src/core/define.ts";
import { type ImportFile, WHOLE_KEY } from "../../src/core/import-file.ts";
import { now, resource } from "../../src/index.ts";
import { app, REASON, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

/*
 * Every way to reach a record, in tables whose own "=" calls these the same. People don't, so each
 * of them has to be a team, a region and a key of its own.
 */
const REGIONS = ["north", "NORTH", "North", "nörth", "north-", " north"];
/** MariaDB also ignores a space at the end, and keys can't differ in less than the database sees. */
const PADDED = "north ";

const PEOPLE = ["manager", "north"];
const fields = ["code", "slot", "region", "role"];
const TYPES = {
  postgres: {
    ...{ code: 'citext COLLATE "C"', region: "text COLLATE loose", at: "timestamptz" },
    role: "citext",
  },
  mysql: {
    ...{ code: "varchar(40)", region: "varchar(40)", at: "datetime(6)" },
    role: "enum('guest', 'GUEST ROOM', 'host')",
  },
  sqlite: {
    ...{ code: "varchar(40) COLLATE NOCASE", region: "nvarchar(40) COLLATE NOCASE" },
    ...{ at: "datetime", role: "text COLLATE NOCASE" },
  },
};

const places = resource({
  ...{ label: "Places", table: "places", title: "code", read: PEOPLE },
  columns: [...fields, "at"],
  scope: (h): Record<string, string> => (h.roles.includes("manager") ? {} : { region: "north" }),
  search: ["code"],
  touch: { at: now },
  create: { fields, access: PEOPLE },
  edit: { fields: ["role", "region"], access: PEOPLE, bulk: true },
  import: { access: PEOPLE },
});
const seen = resource({
  ...{ label: "Seen", table: "seen_places", title: "code", read: PEOPLE, search: ["code"] },
  ...{ columns: ["code", "slot", "region"], primaryKey: ["code", "slot"], scope: places.scope },
});

everyDatabase((target) => {
  let t: TestApp;
  const idOf = (region: string) => `p${REGIONS.indexOf(region)},1`;
  beforeAll(async () => {
    const { code, region, role, at } = TYPES[target.tables];
    await target.db.write(async (tx) => {
      await tx.query(`CREATE TABLE places (code ${code} NOT NULL, slot integer NOT NULL,
        region ${region} NOT NULL, role ${role}, at ${at}, PRIMARY KEY (code, slot))`);
      await tx.query("CREATE VIEW seen_places AS SELECT code, slot, region FROM places");
    });
    await add(
      target.db,
      "places",
      [...REGIONS, PADDED].map((region, i) => ({ code: `p${i}`, slot: 1, region })),
    );
    t = await app(target.db, (def) => ({
      ...def,
      resources: { ...def.resources, places, seen },
    }));
  }, 60_000);
  afterAll(() => t?.system.close());

  const others = () => REGIONS.slice(1).map(idOf);
  const check = async (who: Human, f: Omit<ImportFile, "rows">, rows: string[][]) => {
    const file = { ...f, rows: rows.map((values, i) => ({ row: i + 2, values })) };
    return (await t.kernel.imports.check(who, "places", file)).rows;
  };

  describe("a row scope lets through its own records only", () => {
    test("in lists, counts, charts, choices, exports and views of a table", async () => {
      for (const name of ["places", "seen"]) {
        const { rows } = await t.kernel.records.list(t.north, name, {});
        expect(rows.map((r) => r.id)).toEqual(["p0,1"]);
        expect((await t.kernel.records.count(t.north, name)).count).toBe(1);
        const q = { measure: "count", groupBy: "region" } as const;
        const grouped = await t.kernel.records.aggregate(t.north, name, q);
        expect(grouped.rows).toEqual([{ group: "north", value: "1" }]);
      }
    });

    test("by key, in search and for many at once", async () => {
      const body = { input: { role: "host" }, reason: REASON };
      for (const id of others()) {
        for (const name of ["places", "seen"]) {
          const open = t.kernel.records.get(t.north, name, id);
          await expect(open).rejects.toMatchObject({ code: "not_found" });
        }
        const { version } = await t.kernel.records.get(t.manager, "places", id);
        const edit = t.kernel.actions.run(t.north, "places", id, "edit", { ...body, version });
        await expect(edit).rejects.toMatchObject({ code: "not_found" });
        const records = [{ id, version }];
        const many = await t.kernel.actions.bulk(t.north, "places", "edit", { ...body, records });
        expect(many).toMatchObject({ done: 0, failed: 1 });
        const { found } = await t.kernel.search.all(t.north, id.slice(0, 2));
        expect(found).toEqual([]);
      }
      // Not even what is set on every change.
      for (const id of others()) {
        expect((await t.kernel.records.get(t.manager, "places", id)).values.at).toBe(null);
      }
    });

    test("when a file names others, moves one or adds one", async () => {
      const columns = ["code", "slot", "role"];
      const update = { mode: "update" as const, key: WHOLE_KEY, columns };
      const named = await check(
        t.north,
        update,
        others().map((id) => [...id.split(","), "host"]),
      );
      for (const row of named) expect(row).toMatchObject({ kind: "problem", record: null });
      const moving = { ...update, columns: ["code", "slot", "region"] };
      for (const region of REGIONS.slice(1)) {
        const [moved] = await check(t.north, moving, [["p0", "1", region]]);
        expect(moved?.problems[0]?.message).toContain("outside");
        const added = t.create(t.north, "places", { code: "new", slot: "1", region });
        await expect(added).rejects.toMatchObject({ code: "forbidden" });
      }
    });
  });

  test("filters and groups tell them apart", async () => {
    for (const region of [...REGIONS, PADDED]) {
      for (const filter of [region, { in: [region] }]) {
        const q = { filters: { region: filter } };
        const { rows } = await t.kernel.records.list(t.manager, "places", q);
        expect(rows.map((r) => r.values.region)).toEqual([region]);
      }
    }
    const q = { measure: "count", groupBy: "region" } as const;
    const { rows } = await t.kernel.records.aggregate(t.manager, "places", q);
    expect(rows.map((r) => r.group).toSorted()).toEqual([...REGIONS, PADDED].toSorted());
  });

  test("a key in another spelling finds nothing, alone or in a file", async () => {
    await add(target.db, "places", [{ code: "Key", slot: 2, region: "x" }]);
    const spelled = ["key", "KEY", "Key ", "Kéy"];
    for (const code of spelled) {
      for (const name of ["places", "seen"]) {
        const id = `${encodeURIComponent(code)},2`;
        const open = t.kernel.records.get(t.manager, name, id);
        await expect(open).rejects.toMatchObject({ code: "not_found" });
      }
    }
    const columns = ["code", "slot", "role"];
    const f = { mode: "update" as const, key: WHOLE_KEY, columns };
    const rows = await check(t.manager, f, [
      ...spelled.map((code) => [code, "2", "host"]),
      ["Key", "2", "host"],
    ]);
    expect(rows.map((x) => x.record)).toEqual([null, null, null, null, "Key,2"]);
  });

  test("a file finds links and records by what they are called, and nothing close to it", async () => {
    await add(target.db, "depots", [{ code: "Dock", name: "Harbour", region: "north" }]);
    await add(target.db, "parcels", [{ label: "Only", note: "Blue", region: "north" }]);
    const other = await app(target.db, (def) => ({
      ...def,
      resources: {
        ...def.resources,
        parcels: {
          ...(def.resources.parcels as (typeof def.resources)[string]),
          import: { access: ["manager"] },
        },
      },
    }));
    const look = async (key: string, columns: string[], values: string[][]) => {
      const rows = values.map((v, i) => ({ row: i + 2, values: v }));
      const file = { mode: "both" as const, key, columns, rows };
      return (await other.kernel.imports.check(other.manager, "parcels", file)).rows;
    };
    for (const wrong of ["dock", "DOCK", "Dóck", "Dock ", "harbour", "HARBOUR", "Hárbour"]) {
      // Both in one file, because values of one file are looked up together.
      const rows = await look(
        "label",
        ["label", "depot"],
        [
          ["a", wrong],
          ["b", "Dock"],
          ["c", "Harbour"],
        ],
      );
      expect([wrong, ...rows.map((r) => r.kind)]).toEqual([wrong, "problem", "create", "create"]);
    }
    const byNote = await look(
      "note",
      ["note", "label"],
      [
        ["blue", "x"],
        ["Blue", "y"],
        ["BLUE", "z"],
        ["Blüe", "w"],
      ],
    );
    expect(byNote.map((r) => r.kind)).toEqual(["create", "update", "create", "create"]);
    await other.system.close();
  });

  if (target.tables !== "postgres") return;

  test("types made from others are compared exactly too", async () => {
    await target.db.write(async (tx) => {
      await tx.query("CREATE DOMAIN region_name AS citext");
      await tx.query("CREATE DOMAIN loose_name AS text COLLATE loose");
      await tx.query(`CREATE TABLE made (id integer PRIMARY KEY, d region_name, l loose_name,
        u uuid, c char(8), i interval, tags citext[], n numeric(6,2))`);
      await tx.query(`INSERT INTO made VALUES
        (1, 'north', 'north', 'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11', 'north', '1 day', '{north}', 1),
        (2, 'NORTH', 'NORTH', NULL, 'NORTH', '24 hours', '{NORTH}', 2)`);
    });
    const columns = ["d", "l", "u", "c", "i", "tags", "n"];
    const made = resource({
      ...{ label: "Made", table: "made", title: "id", read: ["manager"], columns },
    });
    const scoped = async (scope: Record<string, string>) => {
      const other = await app(target.db, (def) => ({
        ...def,
        resources: { made: { ...made, scope: () => scope } },
        endpoints: {},
      }));
      const { rows } = await other.kernel.records.list(other.manager, "made", {});
      await other.system.close();
      return rows.map((r) => r.id);
    };
    for (const column of ["d", "l", "c"]) {
      expect(await scoped({ [column]: "north" })).toEqual(["1"]);
      expect(await scoped({ [column]: "NORTH" })).toEqual(["2"]);
      expect(await scoped({ [column]: "North" })).toEqual([]);
    }
    expect(await scoped({ i: "1 day" })).toEqual(["1"]);
    // These have one value that can be written in several ways.
    expect(await scoped({ u: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11" })).toEqual(["1"]);
    expect(await scoped({ u: "A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11" })).toEqual(["1"]);
    expect(await scoped({ n: "1" })).toEqual(["1"]);
    expect(await scoped({ c: "north   " })).toEqual(["1"]);
    const other = await app(target.db, (def) => ({ ...def, resources: { made }, endpoints: {} }));
    const tagged = async (contains: string) => {
      const q = { filters: { tags: { contains } } };
      return (await other.kernel.records.list(other.manager, "made", q)).rows.map((r) => r.id);
    };
    expect(await tagged("north")).toEqual(["1"]);
    expect(await tagged("North")).toEqual([]);
    await other.system.close();
  });

  test("looking up a text still uses the column's index", async () => {
    await target.db.write(async (tx) => {
      await tx.query("CREATE TABLE many (code citext, name text COLLATE loose)");
      await tx.query("INSERT INTO many SELECT 'c' || n, 'n' || n FROM generate_series(1, 5000) n");
      await tx.query("CREATE INDEX many_code ON many (code)");
      await tx.query("CREATE INDEX many_name ON many (name)");
    });
    await target.db.write((tx) => tx.query("ANALYZE many"));
    const { Params } = await import("../../src/db/dialect.ts");
    const { dialect } = target.db;
    for (const [name, type] of [
      ["code", "citext"],
      ["name", "text"],
    ] as const) {
      const c = {
        name,
        type,
        kind: "text",
        nullable: true,
        hasDefault: false,
        generated: false,
      } as const;
      for (const build of [
        (p: InstanceType<typeof Params>) => dialect.equals(`b.${name}`, c, `${name[0]}7`, p),
        (p: InstanceType<typeof Params>) => dialect.among(`b.${name}`, c, [`${name[0]}7`], p),
      ]) {
        const params = new Params(dialect);
        const where = build(params);
        const plan = await target.db.read((tx) =>
          tx.query(`EXPLAIN SELECT 1 FROM many b WHERE ${where}`, params.values),
        );
        expect(JSON.stringify(plan)).toContain(`many_${name}`);
      }
    }
  });
});
