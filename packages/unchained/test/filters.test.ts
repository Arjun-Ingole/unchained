import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { type Filters, filterParams, parseFilters } from "../src/core/filters.ts";
import { setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
  await t.company.write(async (tx) => {
    await tx.query(`INSERT INTO vendors (name, country, created_at)
      VALUES ('100%_real', '', '2026-08-01T23:30:00Z')`);
  });
});
const names = async (filters: Filters) =>
  (await t.kernel.records.list(t.sam, "vendors", { filters, limit: 100 })).rows.map(
    (r) => r.values.name,
  );
const amounts = async (filters: Filters) =>
  (await t.kernel.records.list(t.sam, "invoices", { filters, limit: 100 })).rows.map((r) =>
    Number(r.values.amount),
  );

describe("addresses", () => {
  test("survive a round trip, whatever the column is called", () => {
    const filters: Filters = {
      status: { in: ["open", "a,b", "x&y=z"] },
      amount: { gte: "100", lt: "500" },
      "odd.in.name": { is: "x" },
      note: { empty: true },
    };
    const params = new URLSearchParams(filterParams(filters));
    expect(parseFilters(new URLSearchParams(params.toString()))).toEqual(filters);
  });

  test("the plain form still works, and other parameters are ignored", () => {
    const params = new URLSearchParams("f.status=open&sort=amount&search=f.x&offset=0");
    expect(parseFilters(params)).toEqual({ status: { is: "open" } });
    expect(filterParams({ status: "open" })).toEqual([["f.status", "open"]]);
  });

  test("an unknown operator is refused, not ignored", () => {
    for (const address of ["f-like.name=x", "f-.name=x", "f-constructor.name=x"]) {
      expect(() => parseFilters(new URLSearchParams(address))).toThrow("Unknown filter");
    }
  });
});

describe("operators", () => {
  test("combine on one column and across columns", async () => {
    const found = await amounts({ amount: { gte: "1000", lt: "2000" }, status: "open" });
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((n) => n >= 1000 && n < 2000)).toBe(true);
  });

  test("contains treats wildcards as text", async () => {
    expect(await names({ name: { contains: "HALDEN" } })).toEqual(["Halden Cloud"]);
    expect(await names({ name: { contains: "%_" } })).toEqual(["100%_real"]);
  });

  test("one of, not, empty and not empty", async () => {
    expect(await names({ country: { in: ["NO", "JP"] } })).toEqual([
      "Halden Cloud",
      "Mori Design Studio",
    ]);
    expect(await names({ country: { empty: true } })).toEqual(["100%_real"]);
    expect(await names({ category: { empty: true } })).toEqual(["100%_real"]);
    expect(await names({ country: { filled: true } })).toHaveLength(12);
    // "Not" includes records without a value, which plain SQL would drop.
    expect(await names({ category: { not: "Software" } })).toContain("100%_real");
  });

  test("dates compare as dates", async () => {
    const after = await names({ created_at: { gte: "2026-08-01" } });
    expect(after).toEqual(["100%_real"]);
    const { rows } = await t.kernel.records.list(t.sam, "invoices", {
      filters: { due_date: { gt: "2027-01-10", lte: "2027-01-20" } },
      limit: 100,
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(String(r.values.due_date) > "2027-01-10").toBe(true);
      expect(String(r.values.due_date) <= "2027-01-20").toBe(true);
    }
  });

  test("refuses sensitive columns, wrong operators and malformed values", async () => {
    const bad: Filters[] = [
      { bank_account: { contains: "TEST" } },
      { bank_account: { filled: true } },
      { name: { gt: "a" } },
      { name: { constructor: "a" } as never },
      { country: { in: [] } },
      { country: { in: Array.from({ length: 101 }, String) } },
      { country: { is: 5 } as never },
      { created_at: { gte: "yesterday-ish" } },
      { status: { is: "nope" } },
    ];
    for (const filters of bad) {
      await expect(t.kernel.records.list(t.priya, "vendors", { filters })).rejects.toMatchObject({
        code: "invalid",
      });
      await expect(t.kernel.records.count(t.priya, "vendors", { filters })).rejects.toMatchObject({
        code: "invalid",
      });
    }
  });
});

describe("counts and summaries", () => {
  test("a count follows the filter and stops at a limit", async () => {
    expect(await t.kernel.records.count(t.sam, "invoices")).toEqual({ count: 84, more: false });
    expect(
      await t.kernel.records.count(t.sam, "invoices", { filters: { status: "on_hold" } }),
    ).toEqual({ count: 12, more: false });
    const big = await setup();
    await big.company.write((tx) =>
      tx.query("INSERT INTO vendors (name) SELECT 'V' || n FROM generate_series(1, 1200) n"),
    );
    expect(await big.kernel.records.count(big.sam, "vendors")).toEqual({ count: 1000, more: true });
  });

  test("measures match the records", async () => {
    const open = await amounts({ status: "open" });
    const ask = (measure: "sum" | "avg" | "min" | "max" | "count") =>
      t.kernel.records.aggregate(t.sam, "invoices", {
        measure,
        column: "amount",
        filters: { status: "open" },
      });
    const value = async (m: Parameters<typeof ask>[0]) => Number((await ask(m)).rows[0]?.value);
    const sum = open.reduce((a, b) => a + b, 0);
    expect(await value("count")).toBe(open.length);
    expect(await value("sum")).toBeCloseTo(sum, 2);
    expect(await value("avg")).toBeCloseTo(sum / open.length, 4);
    expect(await value("min")).toBe(Math.min(...open));
    expect(await value("max")).toBe(Math.max(...open));
  });

  test("groups by choice, link and period", async () => {
    const by = async (groupBy: string, interval?: "month") =>
      (
        await t.kernel.records.aggregate(t.sam, "invoices", {
          measure: "count",
          groupBy,
          ...(interval ? { interval } : {}),
        })
      ).rows;
    expect((await by("status")).map((r) => r.group)).toEqual(["open", "paid", "on_hold"]);
    expect(await by("vendor_id")).toContainEqual({ group: "2", title: "Halden Cloud", value: "7" });
    const months = await by("due_date", "month");
    expect(months.map((r) => r.group)).toEqual(["2027-01-01", "2027-02-01"]);
    expect(months.reduce((n, r) => n + Number(r.value), 0)).toBe(84);
  });

  test("refuse sensitive columns and nonsense", async () => {
    const bad = [
      { measure: "count", groupBy: "bank_account" },
      { measure: "max", column: "bank_account" },
      { measure: "sum", column: "name" },
      { measure: "sum" },
      { measure: "count", groupBy: "created_at" },
      { measure: "count", groupBy: "country", interval: "day" },
      { measure: "count", interval: "day" },
      { measure: "count", groupBy: "created_at", interval: "'); DROP TABLE vendors; --" },
      { measure: "pg_sleep", column: "id" },
    ];
    for (const q of bad) {
      await expect(t.kernel.records.aggregate(t.lena, "vendors", q as never)).rejects.toMatchObject(
        { code: "invalid" },
      );
    }
  });

  test("stay inside the row scope, and are logged for agents", async () => {
    const s = await setup((def) => ({
      ...def,
      resources: {
        ...def.resources,
        vendors: {
          ...(def.resources.vendors as never as object),
          scope: (h: { roles: string[] }) =>
            h.roles.includes("support") ? { country: "GB" } : null,
        } as never,
      },
    }));
    const count = { measure: "count" } as const;
    expect((await s.kernel.records.aggregate(s.sam, "vendors", count)).rows[0]?.value).toBe("3");
    expect(await s.kernel.records.count(s.sam, "vendors")).toEqual({ count: 3, more: false });
    expect((await s.kernel.records.aggregate(s.priya, "vendors", count)).rows).toEqual([
      { group: null, value: "0" },
    ]);
    expect(await s.kernel.records.count(s.priya, "vendors")).toEqual({ count: 0, more: false });
    const { actor } = await s.agent(s.sam);
    await s.kernel.records.aggregate(actor, "vendors", { ...count, groupBy: "country" });
    expect((await s.audit())[0]).toMatchObject({
      kind: "read",
      actor: { kind: "agent" },
      detail: "Summarized count by country",
    });
  });
});
