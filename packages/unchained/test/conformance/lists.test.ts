import { afterAll, beforeAll, expect, test } from "bun:test";
import { manifest } from "../../src/core/manifest.ts";
import { type ResourceDef, resource } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { everyDatabase } from "./databases.ts";

const access = ["manager"];
const fields = ["name", "tags", "sizes", "moods", "serials"];
const posts = resource({
  ...{ label: "Posts", table: "posts", title: "name", read: access },
  columns: [...fields, "days", "grid"],
  search: ["tags"],
  create: { fields, access },
  edit: { fields, access },
  import: { access },
});

// Only Postgres has a type for lists.
everyDatabase(
  (target) => {
    let t: TestApp;
    const starts = (change: Partial<ResourceDef> = {}) =>
      app(target.db, (def) => ({
        ...def,
        resources: { ...def.resources, posts: { ...posts, ...change } },
      }));
    beforeAll(async () => {
      await target.db.write(async (tx) => {
        await tx.query("CREATE TYPE mood AS ENUM ('happy', 'sad')");
        await tx.query(`CREATE TABLE posts (id serial PRIMARY KEY, name text NOT NULL,
          tags text[] NOT NULL, sizes integer[], moods mood[], serials bigint[], days date[],
          grid integer[][])`);
      });
      t = await starts();
    }, 60_000);
    afterAll(() => t.system.close());
    const get = async (id: string) => await t.kernel.records.get(t.manager, "posts", id);
    const found = async (q: object) =>
      (await t.kernel.records.list(t.manager, "posts", q)).rows.map((r) => r.values.name);

    test("items keep every character, their order and every digit", async () => {
      const tags = ['a,b {"c"}', "NULL", "", "\\", "it's\nnew", "a,b"];
      const serials = ["9007199254740993", "-1"];
      const input = { name: "A", tags, sizes: ["3", "1"], moods: ["sad"], serials };
      const id = await t.create(t.manager, "posts", input);
      expect((await get(id)).values).toMatchObject({ ...input, sizes: [3, 1] });
    });

    test("an empty list isn't the same as none", async () => {
      const id = await t.create(t.manager, "posts", { name: "B", tags: [], sizes: null });
      expect((await get(id)).values).toMatchObject({ tags: [], sizes: null, moods: null });
      const { version } = await get(id);
      const body = { input: { sizes: [], moods: ["happy"] }, version, reason: "Tidying up" };
      await t.kernel.actions.run(t.manager, "posts", id, "edit", body);
      expect((await get(id)).values).toMatchObject({ sizes: [], moods: ["happy"] });
    });

    test("can come from a file", async () => {
      const columns = ["name", "tags", "sizes", "moods"];
      const send = (values: (string | null)[]) => {
        const file = { mode: "both" as const, key: "name", columns, rows: [{ row: 2, values }] };
        return t.kernel.imports.check(t.manager, "posts", file);
      };
      await t.create(t.manager, "posts", { name: "F", tags: ["x,y"], sizes: ["1", "2"] });
      const [same] = (await send(["F", '["x,y"]', '["1","2"]', null])).rows;
      expect(same?.kind).toBe("same");
      const [changed] = (await send(["F", '["x"]', '["1","2"]', '["sad"]'])).rows;
      expect(Object.keys(changed?.changes ?? {})).toEqual(["tags", "moods"]);
      const [wrong] = (await send(["G", "x", '["1"]', '["angry"]'])).rows;
      expect(wrong?.problems.map((p) => p.column)).toEqual(["tags", "moods"]);
    });

    test("can be filtered by an exact item and searched by part of one", async () => {
      expect(await found({ filters: { tags: { contains: "a,b" } } })).toEqual(["A"]);
      expect(await found({ filters: { tags: { contains: "a" } } })).toEqual([]);
      expect(await found({ filters: { sizes: { contains: "3" } } })).toEqual(["A"]);
      expect(await found({ filters: { sizes: { empty: true } } })).toEqual(["B"]);
      expect(await found({ filters: { moods: { contains: "happy" } } })).toEqual(["B"]);
      expect(await found({ search: "new" })).toEqual(["A"]);
      const wrong = found({ filters: { sizes: { contains: "x" } } });
      await expect(wrong).rejects.toMatchObject({ code: "invalid" });
      await expect(found({ filters: { tags: "a" } })).rejects.toMatchObject({ code: "invalid" });
    });

    test("items that don't fit are refused", async () => {
      for (const wrong of [
        { sizes: ["x"] },
        { moods: ["angry"] },
        { tags: "a" },
        { tags: [["a"]] },
      ]) {
        const made = t.create(t.manager, "posts", { name: "C", tags: [], ...wrong });
        await expect(made).rejects.toMatchObject({ code: "invalid" });
      }
    });

    test("the form knows what the items are", () => {
      const form = manifest(t.kernel, t.manager).find((r) => r.name === "posts")?.create;
      const field = (name: string) => form?.fields.find((f) => f.name === name);
      expect(field("tags")).toMatchObject({ type: "list", required: true });
      expect(field("sizes")).toMatchObject({ type: "list", numbers: true, nullable: true });
      expect(field("moods")).toMatchObject({ type: "list", options: ["happy", "sad"] });
    });

    test("other lists are shown, and can't be edited by mistake", async () => {
      await target.db.write((tx) =>
        tx.query(`INSERT INTO posts (name, tags, days, grid)
                  VALUES ('D', '{}', '{2026-01-02}', '{{1,2},{3,4}}')`),
      );
      const { rows } = await t.kernel.records.list(t.manager, "posts", { filters: { name: "D" } });
      expect(rows[0]?.values).toMatchObject({
        days: ["2026-01-02"],
        grid: [
          [1, 2],
          [3, 4],
        ],
      });
      const change = { edit: { fields: ["days"], access } };
      await expect(starts(change)).rejects.toThrow("date[], which can only be shown");
    });
  },
  ["Embedded Postgres", "Postgres"],
);
