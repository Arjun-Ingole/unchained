import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AppDef, type ResourceDef, resource } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { add, everyDatabase, NAMES } from "./databases.ts";

const access = ["manager"];
const reason = "Checked every name there is";
const columns = ["order", "v", "g", ...NAMES];
const hostile = resource({
  ...{ label: "Hostile", table: "select", title: "title", read: access, columns },
  search: NAMES,
  links: { t: "hostile", b: "hostile" },
  sort: { column: "v", direction: "asc" },
  create: { fields: columns, access },
  edit: { fields: columns.slice(1), access },
  import: { access },
  export: { access },
});

everyDatabase((target) => {
  let t: TestApp;
  const starts = (resources: AppDef["resources"]) =>
    app(target.db, (def) => ({ ...def, resources, endpoints: {} }));
  beforeAll(async () => {
    t = await starts({ hostile });
    const row = (key: string, v: number, more: object = {}) => ({
      ...Object.fromEntries(NAMES.map((name, i) => [name, `${key}${i}`])),
      ...{ order: key, v, g: `2026-01-0${v}`, t: null, b: null, $version: `hidden ${key}` },
      ...more,
    });
    await add(target.db, "select", [row("one", 1), row("two", 2, { t: "one", b: "one" })]);
  }, 60_000);
  afterAll(() => t?.system.close());
  const get = (id: string) => t.kernel.records.get(t.manager, "hostile", id);
  const list = async (q: object) =>
    (await t.kernel.records.list(t.manager, "hostile", q)).rows.map((r) => r.id);

  describe("a table whose columns are called like parts of a query", () => {
    test("is read, sorted, filtered, grouped and searched by every one of them", async () => {
      const { values, links } = await get("two");
      for (const [i, name] of NAMES.entries()) {
        const value = name === "t" || name === "b" ? "one" : `two${i}`;
        expect([name, values[name]]).toEqual([name, value]);
        expect([name, await list({ filters: { [name]: value } })]).toEqual([name, ["two"]]);
        expect([name, await list({ sort: name, dir: "desc", limit: 1 })]).toEqual([name, ["two"]]);
        const q = { measure: "sum", column: "v", groupBy: name } as const;
        const { rows } = await t.kernel.records.aggregate(t.manager, "hostile", q);
        expect([name, rows[0]?.group, rows[0]?.value]).toEqual([name, value, "2"]);
        if (value !== "one") expect(await list({ search: value })).toEqual(["two"]);
      }
      const title = `one${NAMES.indexOf("title")}`;
      expect([links.t?.title, links.b?.title]).toEqual([title, title]);
      const choices = await t.kernel.records.choices(t.manager, "hostile", title);
      expect(choices).toEqual([{ id: "one", title }]);
      const { found } = await t.kernel.search.all(t.manager, title);
      expect(found).toMatchObject([{ id: "one", title }]);
      const q = { measure: "count", groupBy: "g", interval: "day" } as const;
      const { rows } = await t.kernel.records.aggregate(t.manager, "hostile", q);
      expect(rows.map((r) => r.group)).toEqual(["2026-01-01", "2026-01-02"]);
    });

    test("has a version that every one of them is part of, listed or not", async () => {
      const { ident } = target.db.dialect;
      const seen = new Set([(await get("one")).version]);
      for (const name of [...NAMES, "$version"]) {
        const change = `UPDATE ${ident("select")} SET ${ident(name)} = 'changed' WHERE ${ident("order")} = 'one'`;
        await target.db.write((tx) => tx.query(change));
        const { version } = await get("one");
        expect(version).toMatch(/^[0-9a-f]{64}$/);
        expect([name, seen.has(version)]).toEqual([name, false]);
        seen.add(version);
      }
    });

    test("is added to, changed, imported and exported", async () => {
      const input = Object.fromEntries(NAMES.map((name, i) => [name, `new${i}`]));
      const whole = { ...input, t: "two", b: "two" };
      const made = { order: "three", v: "3", g: "2026-01-03", ...whole };
      expect(await t.create(t.manager, "hostile", made)).toBe("three");
      for (const name of NAMES) {
        const { version, values } = await get("three");
        expect(values[name]).toBe((whole as Record<string, string>)[name]);
        const body = { input: { [name]: "one" }, version, reason };
        await t.kernel.actions.run(t.manager, "hostile", "three", "edit", body);
        const [entry] = await t.kernel.records.history(t.manager, "hostile", "three");
        expect(Object.keys(entry?.changes ?? {})).toEqual([name]);
      }
      expect((await get("three")).values).toMatchObject(
        Object.fromEntries(NAMES.map((name) => [name, "one"])),
      );
      const rows = [{ row: 2, values: ["three", ...NAMES.map(() => "two")] }];
      const file = { mode: "update" as const, key: "order", columns: ["order", ...NAMES], rows };
      const checked = await t.kernel.imports.check(t.manager, "hostile", file);
      expect(Object.keys(checked.rows[0]?.changes ?? {})).toEqual(NAMES);
      const out = { format: "json", reason } as const;
      const exported = await t.kernel.records.export(t.manager, "hostile", {}, out);
      expect(exported.rows).toBe(3);
    });
  });

  test("two names can't be listed, because a record has them already", async () => {
    await target.db.write((tx) =>
      tx.query(`CREATE TABLE reserved (id integer PRIMARY KEY, a varchar(9),
        ${tx.dialect.ident("$version")} varchar(9), ${tx.dialect.ident("__proto__")} varchar(9))`),
    );
    const start = (more: Partial<ResourceDef>) =>
      starts({
        reserved: {
          ...{ label: "Reserved", table: "reserved", title: "a", read: access, columns: ["a"] },
          ...more,
        },
      });
    await (await start({})).system.close();
    for (const name of ["$version", "__proto__"]) {
      await expect(start({ columns: ["a", name] })).rejects.toThrow("can't be listed");
      const computed = Object.fromEntries([[name, { value: () => 1 }]]);
      const columns = ["id", name];
      const made = start({ table: "depots", title: "name", columns, computed });
      await expect(made).rejects.toThrow();
    }
  });

  if (target.tables !== "postgres") return;

  test("a column of several values named like the table isn't taken for the row", async () => {
    await target.db.write(async (tx) => {
      await tx.query("CREATE TYPE box_size AS (name text, amount int, b int)");
      await tx.query("CREATE TABLE boxes (id int PRIMARY KEY, name text, amount int, b box_size)");
      await tx.query("INSERT INTO boxes VALUES (1, 'x', 10, ROW('y', 2, 3))");
    });
    const boxes = resource({
      ...{ label: "Boxes", table: "boxes", title: "name", read: access },
      columns: ["name", "amount"],
      edit: { fields: ["name"], access },
    });
    const other = await starts({ boxes });
    const read = () => other.kernel.records.get(other.manager, "boxes", "1");
    const before = await read();
    expect(before.values).toMatchObject({ name: "x", amount: 10 });
    await target.db.write((tx) => tx.query("UPDATE boxes SET amount = 999999"));
    expect((await read()).version).not.toBe(before.version);
    const edit = other.kernel.actions.run(other.manager, "boxes", "1", "edit", {
      ...{ input: { name: "z" }, version: before.version, reason },
    });
    await expect(edit).rejects.toMatchObject({ code: "conflict" });
    await other.system.close();
  });
});
