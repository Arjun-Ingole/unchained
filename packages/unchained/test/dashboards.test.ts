import { beforeAll, describe, expect, test } from "bun:test";
import { ShortCache } from "../src/core/cache.ts";
import type { Human } from "../src/core/define.ts";
import type { Widget } from "../src/core/extend.ts";
import { setup } from "./setup.ts";

const number = (label: string, resource: string): Widget => ({
  ...{ kind: "number", label, resource, measure: "count" },
});
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup((def) => ({
    ...def,
    resources: {
      ...def.resources,
      vendors: {
        ...(def.resources.vendors as NonNullable<typeof def.resources.vendors>),
        read: ["finance"],
        scope: (h: Human): Record<string, string> =>
          h.roles.includes("finance_lead") ? {} : { country: "GB" },
      },
    },
    dashboards: {
      ...def.dashboards,
      mixed: {
        label: "Mixed",
        read: ["support", "finance"],
        widgets: [
          number("Invoices", "invoices"),
          number("Vendors", "vendors"),
          { kind: "table", label: "All", resource: "vendors" },
          { ...number("Broken", "invoices"), filters: { due_date: "not a date" } },
        ],
      },
      leads: { label: "Leads", read: ["finance_lead"], widgets: [number("V", "vendors")] },
      hidden: { label: "Hidden", read: ["support"], widgets: [number("V", "vendors")] },
    },
  }));
});

describe("dashboards", () => {
  test("the example shows every kind of widget with real figures", async () => {
    const d = await t.kernel.dashboards.get(t.priya, "overview");
    const kinds = d.widgets.map((w) => w.kind);
    expect(kinds).toEqual(["number", "number", "number", "line", "bar", "table"]);
    const count = await t.kernel.records.count(t.priya, "invoices", {
      filters: { status: "open" },
    });
    expect(d.widgets[0]).toMatchObject({ label: "Open invoices", value: String(count.count) });
    const bar = d.widgets.find((w) => w.kind === "bar");
    expect(bar?.rows.map((r) => r.group).sort()).toEqual(["on_hold", "open", "paid"]);
    const line = d.widgets.find((w) => w.kind === "line");
    expect(line?.rows.length).toBeGreaterThan(3);
    const table = d.widgets.find((w) => w.kind === "table");
    expect(Object.keys(table?.rows[0]?.values ?? {})).toEqual(table?.columns ?? []);
  });

  test("leave out widgets and whole dashboards someone can't see", async () => {
    const names = (h: typeof t.sam) => t.kernel.dashboards.list(h).map((d) => d.name);
    expect(names(t.sam)).toEqual(["overview", "mixed"]);
    expect(names(t.lena)).toContain("leads");
    const d = await t.kernel.dashboards.get(t.sam, "mixed");
    expect(d.widgets.map((w) => w.label)).toEqual(["Invoices", "Broken"]);
    expect(JSON.stringify(d)).not.toContain("vendors");
    for (const name of ["leads", "nope"]) {
      await expect(t.kernel.dashboards.get(t.sam, name)).rejects.toMatchObject({
        code: "not_found",
      });
    }
  });

  test("count only rows in the viewer's scope, and never share results between people", async () => {
    const vendors = async (h: typeof t.sam) =>
      (await t.kernel.dashboards.get(h, "mixed")).widgets.find((w) => w.label === "Vendors");
    expect(await vendors(t.lena)).toMatchObject({ value: "12" });
    expect(await vendors(t.priya)).toMatchObject({ value: "3" });
    // The same person with fewer roles doesn't get the cached answer.
    expect(await vendors({ ...t.lena, roles: ["finance"] })).toMatchObject({ value: "3" });
  });

  test("mask sensitive columns and contain the damage of a broken widget", async () => {
    const d = await t.kernel.dashboards.get(t.priya, "mixed");
    const table = d.widgets.find((w) => w.kind === "table");
    expect(table?.columns).not.toContain("bank_account");
    expect(JSON.stringify(d)).not.toContain("TEST-4");
    expect(d.widgets.at(-1)).toMatchObject({ kind: "error" });
  });

  test("give an agent only what it was given", async () => {
    const { actor } = await t.agent(t.priya, ["invoices"]);
    const d = await t.kernel.dashboards.get(actor, "mixed");
    expect(d.widgets.map((w) => w.label)).toEqual(["Invoices", "Broken"]);
    expect((await t.audit()).some((e) => e.kind === "read" && e.actor.id === actor.id)).toBe(true);
  });

  test("mistakes stop the app from starting", async () => {
    const broken = (w: Widget) =>
      setup((def) => ({
        ...def,
        dashboards: { d: { label: "D", read: ["finance"], widgets: [w] } },
      }));
    await expect(broken(number("N", "nope"))).rejects.toThrow('unknown resource "nope"');
    await expect(
      broken({ ...number("N", "vendors"), filters: { bank_account: "TEST-40210" } }),
    ).rejects.toThrow("bank_account");
    await expect(
      broken({ kind: "table", label: "T", resource: "vendors", columns: ["bank_account"] }),
    ).rejects.toThrow("bank_account");
  }, 30_000);
});

test("the short cache shares work, stays bounded and forgets failures", async () => {
  const cache = new ShortCache(1000, 2);
  let loads = 0;
  const load = async () => ++loads;
  expect(await Promise.all([cache.get("a", load), cache.get("a", load)])).toEqual([1, 1]);
  await cache.get("b", load);
  await cache.get("c", load);
  expect(await cache.get("a", load)).toBe(4);
  const fail = async () => {
    throw new Error("down");
  };
  await expect(cache.get("x", fail)).rejects.toThrow("down");
  expect(await cache.get("x", load)).toBe(5);
});
