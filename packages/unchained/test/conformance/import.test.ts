import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Human } from "../../src/core/define.ts";
import type { ImportFile } from "../../src/core/import-file.ts";
import { app, REASON, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

/** The same rules must hold whichever database refuses, compares or undoes something. */
everyDatabase((target) => {
  let t: TestApp;
  beforeAll(async () => {
    t = await app(target.db, (def) => ({
      ...def,
      resources: {
        ...def.resources,
        parcels: {
          ...(def.resources.parcels as (typeof def.resources)[string]),
          import: { access: ["manager", "north"] },
        },
      },
    }));
    await add(target.db, "depots", [
      { code: "A", name: "Alpha", region: "north" },
      { code: "B", name: "Beta", region: "south" },
    ]);
    await add(target.db, "parcels", [
      { label: "Old", serial: "7", price: "0.10", due: "2026-01-04", region: "north" },
      { label: "South", serial: "8", price: "0.20", region: "south" },
    ]);
  }, 60_000);
  afterAll(() => t.system.close());

  const file = (key: string, columns: string[], rows: (string | null)[][]): ImportFile => ({
    ...{ mode: "both", key, columns },
    rows: rows.map((values, i) => ({ row: i + 2, values })),
  });
  const send = async (who: Human, f: ImportFile) => {
    const { rows } = await t.kernel.imports.check(who, "parcels", f);
    const checked = f.rows.map((x, i) => ({ ...x, version: rows[i]?.version ?? null }));
    const body = { file: { ...f, rows: checked }, reason: REASON };
    return { rows, result: await t.kernel.imports.run(who, "parcels", body) };
  };

  describe("a file", () => {
    test("adds and changes records with every kind of value", async () => {
      const columns = ["label", "depot", "price", "fragile", "due", "seen_at", "details", "note"];
      const { rows, result } = await send(
        t.manager,
        file("label", columns, [
          [
            "New",
            "Alpha",
            "12.50",
            "true",
            "2026-03-01",
            "2026-03-01T10:00:00Z",
            '{"a":1}',
            "é\n,",
          ],
          ["Old", "B", "0.1", null, "2026-01-04", null, null, "=1+1"],
        ]),
      );
      expect(rows.map((x) => x.kind)).toEqual(["create", "update"]);
      // 0.10 and 0.1 are the same price, and the day is the same too.
      expect(Object.keys(rows[1]?.changes ?? {})).toEqual(["depot", "note"]);
      expect(result).toEqual({ status: "done", create: 1, update: 1 });
      const { rows: made } = await t.kernel.records.list(t.manager, "parcels", { search: "New" });
      expect(made[0]?.values).toMatchObject({ label: "New", depot: "A", due: "2026-03-01" });
      expect(Number(made[0]?.values.price)).toBe(12.5);
      const again = file("label", columns, [
        ["New", "A", "12.5", "true", "2026-03-01", "2026-03-01T10:00:00Z", '{"a":1}', "é\n,"],
      ]);
      const { rows: same } = await t.kernel.imports.check(t.manager, "parcels", again);
      expect(same[0]?.kind).toBe("same");
    });

    test("is undone as a whole when one row is refused", async () => {
      const rows = [["U1"], ["U2"], ["Much too long for forty characters, so it is refused"]];
      const before = await t.labels({});
      const { result } = await send(t.manager, file("label", ["label"], rows));
      expect(result).toMatchObject({ status: "refused", problems: [{ row: 4 }] });
      expect(await t.labels({})).toEqual(before);
    });

    test("matches numbers by value, and nothing that isn't one", async () => {
      const f = file(
        "serial",
        ["serial", "label"],
        [
          ["007", "Old"],
          ["seven", "X"],
          ["99999999999999999999999999", "Y"],
        ],
      );
      const { rows } = await t.kernel.imports.check(t.manager, "parcels", f);
      expect(rows[0]?.record).not.toBeNull();
      expect(rows[1]?.record).toBeNull();
      expect(rows[2]?.record).toBeNull();
    });

    test("tells nothing about records outside the person's own", async () => {
      const f = file("label", ["label", "note"], [["South", "x"]]);
      const { rows } = await t.kernel.imports.check(t.north, "parcels", f);
      expect(rows[0]).toMatchObject({ kind: "create", record: null });
      const away = file("label", ["label", "region"], [["Mine", "south"]]);
      const { rows: refused } = await t.kernel.imports.check(t.north, "parcels", away);
      expect(refused[0]?.kind).toBe("problem");
    });

    test("and a search find the same record by its key or exact text", async () => {
      const find = async (term: string, who = t.manager) =>
        (await t.kernel.search.all(who, term)).found.map((f) => [f.title, f.exact]);
      expect(await find("old")).toEqual([["Old", true]]);
      expect(await find("Ol")).toEqual([["Old", false]]);
      expect(await find("Alpha")).toEqual([]);
      expect(await find("A")).toContainEqual(["Alpha", true]);
      expect(await find("South", t.north)).toEqual([]);
    });
  });
});
