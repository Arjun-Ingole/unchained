import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Filters } from "../../src/core/filters.ts";
import { app, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

/** Pairs that many collations call equal. People don't, so neither may a filter or a scope. */
const LOOKALIKES = ["cafe", "CAFE", "Cafe", "café", "cafe ", " cafe", "cafe\u0301"];

everyDatabase((target) => {
  let t: TestApp;
  beforeAll(async () => {
    t = await app(target.db);
    await add(target.db, "depots", [
      { code: "A", name: "Alpha", region: "north" },
      { code: "B", name: "Beta", region: "south" },
    ]);
    await add(target.db, "parcels", [
      ...LOOKALIKES.map((note, i) => ({ label: `L${i}`, note, region: note })),
      { label: "N1", serial: "3", price: "0.10", due: "2026-01-04", depot: "A", region: "north" },
      { label: "N2", serial: "1", price: "0.20", due: "2026-01-05", depot: "B", region: "north" },
      { label: "N3", serial: "2", price: "1.25", due: "2026-01-31", region: "north" },
      { label: "N4", serial: null, price: "-0.05", due: "2026-02-01", region: "south" },
      { label: "P1", note: "100% sure_thing!", region: "p" },
      { label: "P2", note: "100 per cent sure-thing", region: "p" },
      { label: "P3", note: "", region: "p" },
      { label: "P4", note: "ÉCLAIR", region: "p" },
    ]);
  }, 60_000);
  afterAll(() => t?.system.close());
  const among = (prefix: string, filters: Filters) =>
    t
      .labels({ filters, sort: "label" })
      .then((all) => all.filter((x) => `${x}`.startsWith(prefix)));

  describe("text", () => {
    test("is equal only when it is the same", async () => {
      for (const [i, note] of LOOKALIKES.entries()) {
        expect(await t.labels({ filters: { note } })).toEqual([`L${i}`]);
        expect(await t.labels({ filters: { note: { in: [note, "nothing"] } } })).toEqual([`L${i}`]);
        expect(await among("L", { note: { not: note } })).toHaveLength(LOOKALIKES.length - 1);
      }
    });

    test("that is missing is not equal to anything", async () => {
      expect(await among("N", { note: { not: "cafe" } })).toHaveLength(4);
      expect(await among("N", { note: { empty: true } })).toHaveLength(4);
      expect(await among("P", { note: { empty: true } })).toEqual(["P3"]);
      expect(await among("P", { note: { filled: true } })).toEqual(["P1", "P2", "P4"]);
    });

    test("is searched in any letter case, without wildcards", async () => {
      expect(await t.labels({ search: "SURE_" })).toEqual(["P1"]);
      expect(await t.labels({ search: "100%" })).toEqual(["P1"]);
      expect(await t.labels({ search: "thing!" })).toEqual(["P1"]);
      expect(await among("P", { note: { contains: "Sure" } })).toEqual(["P1", "P2"]);
      expect(await among("L", { note: { contains: "é" } })).toEqual(["L3"]);
      // SQLite only knows the letter case of A to Z.
      const capital = await among("L", { note: { contains: "É" } });
      expect(capital).toEqual(target.tables === "sqlite" ? [] : ["L3"]);
    });

    test("is grouped by exact value", async () => {
      const filters = { note: { contains: "caf" } };
      const q = { measure: "count", groupBy: "note", filters } as const;
      const { rows } = await t.kernel.records.aggregate(t.manager, "parcels", q);
      expect(rows.map((r) => r.group).toSorted()).toEqual(LOOKALIKES.toSorted());
      expect(rows.every((r) => r.value === "1")).toBe(true);
    });
  });

  test("missing values sort last in both directions", async () => {
    const filters = { price: { lt: "2" } };
    const by = (dir: "asc" | "desc") => t.labels({ filters, sort: "serial", dir });
    expect(await by("asc")).toEqual(["N2", "N3", "N1", "N4"]);
    expect(await by("desc")).toEqual(["N1", "N3", "N2", "N4"]);
  });

  test("choices sort in the order they were defined", async () => {
    if (target.tables === "sqlite") return; // It has no type for choices.
    await add(target.db, "parcels", [
      { label: "S1", status: "sent", region: "s" },
      { label: "S2", status: "on_hold", region: "s" },
      { label: "S3", status: "waiting", region: "s" },
    ]);
    const filters = { region: "s" };
    expect(await t.labels({ filters, sort: "status" })).toEqual(["S3", "S2", "S1"]);
  });

  test("pages don't overlap", async () => {
    const q = { sort: "status", limit: 5 };
    const pages = [];
    for (const offset of [0, 5, 10, 15, 20]) pages.push(...(await t.labels({ ...q, offset })));
    expect(new Set(pages).size).toBe(pages.length);
    const { count } = await t.kernel.records.count(t.manager, "parcels");
    expect(pages).toHaveLength(count);
  });

  test("sums, averages and periods are exact", async () => {
    const filters = { price: { lt: "2" } };
    const measure = async (measure: "sum" | "avg" | "min" | "max", column = "price") =>
      (await t.kernel.records.aggregate(t.manager, "parcels", { measure, column, filters })).rows[0]
        ?.value;
    expect(Number(await measure("sum"))).toBe(1.5);
    expect(await measure("sum", "serial")).toBe("6");
    expect(await measure("avg", "serial")).toBe("2");
    expect(await measure("avg")).toBe("0.375");
    expect(Number(await measure("min"))).toBe(-0.05);
    expect(Number(await measure("max"))).toBe(1.25);
    const periods = async (interval: "day" | "week" | "month") => {
      const q = { measure: "count", groupBy: "due", interval, filters } as const;
      const { rows } = await t.kernel.records.aggregate(t.manager, "parcels", q);
      return rows.map((r) => [r.group, r.value]);
    };
    expect(await periods("month")).toEqual([
      ["2026-01-01", "3"],
      ["2026-02-01", "1"],
    ]);
    expect(await periods("week")).toEqual([
      ["2025-12-29", "1"],
      ["2026-01-05", "1"],
      ["2026-01-26", "2"],
    ]);
    expect((await periods("day")).map(([day]) => day)).toContain("2026-01-31");
  });

  test("links show titles, and only of records the person may see", async () => {
    const titles = async (who: typeof t.manager) => {
      const q = { filters: { depot: { in: ["A", "B"] } }, sort: "label" };
      const { rows } = await t.kernel.records.list(who, "parcels", q);
      return rows.map((r) => r.links.depot?.title);
    };
    expect(await titles(t.manager)).toEqual(["Alpha", "Beta"]);
    expect(await titles(t.north)).toEqual(["Alpha", undefined]);
    expect(await t.kernel.records.choices(t.north, "depots", "a")).toEqual([
      { id: "A", title: "Alpha" },
    ]);
  });
});
