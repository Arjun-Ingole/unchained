import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { AppDef, ResourceDef } from "../src/core/define.ts";
import { usesOf } from "../src/core/uses.ts";
import { setup } from "./setup.ts";

setDefaultTimeout(30_000);

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
const withVendors = (change: Partial<ResourceDef>) => (def: AppDef) => ({
  ...def,
  resources: {
    ...def.resources,
    vendors: { ...def.resources.vendors, ...change } as ResourceDef,
  },
});

describe("searching everywhere", () => {
  const search = async (text: string, who = t.sam) => (await t.kernel.search.all(who, text)).found;

  test("finds the one record with this number or address, in any letter case", async () => {
    const [invoice, ...more] = await search(" inv-2007 ");
    expect(more).toEqual([]);
    expect(invoice).toMatchObject({ resource: "invoices", title: "INV-2007", exact: true });
    expect(await search("BILLING@kestrel-legal.test")).toEqual([
      {
        ...{ resource: "vendors", id: "4", title: "Kestrel Legal", exact: true },
        by: { label: "Email", value: "billing@kestrel-legal.test" },
      },
    ]);
  });

  test("finds keys in every list, and a few that only contain the text", async () => {
    const byKey = await search("7");
    expect(byKey.map((f) => [f.resource, f.id, f.exact])).toEqual([
      ["invoices", "7", true],
      ["vendors", "7", true],
    ]);
    const parts = await search("INV-200");
    expect(parts).toHaveLength(5);
    expect(parts.every((f) => !f.exact)).toBe(true);
    expect(await search("")).toEqual([]);
    expect(await search("no such thing")).toEqual([]);
    expect(await search("99999999999999999999999")).toEqual([]);
  });

  test("an exact match is found however many others contain the same text", async () => {
    await t.company.write((tx) =>
      tx.query(`INSERT INTO vendors (name, email)
        SELECT 'A ' || n, 'z@short.test.' || n FROM generate_series(1, 20) n
        UNION ALL SELECT 'Zed', 'z@short.test'`),
    );
    const found = await search("z@short.test");
    expect(found.filter((f) => f.exact).map((f) => f.title)).toEqual(["Zed"]);
  });

  test("never finds what the person can't see, or a hidden value", async () => {
    expect(await search("TEST-40210", t.priya)).toEqual([]);
    const s = await setup(withVendors({ read: ["finance"], scope: () => ({ country: "GB" }) }));
    expect((await s.kernel.search.all(s.sam, "Kestrel Legal")).found).toEqual([]);
    expect((await s.kernel.search.all(s.priya, "Kestrel Legal")).found).toEqual([]);
    expect((await s.kernel.search.all(s.priya, "Marlow Recruiting")).found).toHaveLength(1);
  });

  test("says which list didn't answer, and still shows the others", async () => {
    const s = await setup();
    await s.company.write((tx) => tx.query("ALTER TABLE invoices RENAME TO gone"));
    const answer = await s.kernel.search.all(s.sam, "Kestrel");
    expect(answer.failed).toEqual(["Invoices"]);
    expect(answer.found).toHaveLength(1);
  });
});

describe("what the menu shows", () => {
  const plain = (def: AppDef): AppDef => ({
    ...def,
    endpoints: {},
    pages: {},
    dashboards: {},
    resources: {
      vendors: {
        ...{ label: "Vendors", table: "vendors", title: "name", columns: ["name"] },
        ...{ read: ["support", "finance"], edit: { fields: ["name"], access: ["support"] } },
      },
    },
  });

  test("leaves out agents, requests and access until there is a use for them", async () => {
    const s = await setup(plain);
    expect(await usesOf(s.kernel, s.sam)).toEqual({
      ...{ requests: false, agents: false, access: false },
    });
    await s.agent(s.sam, ["vendors"], false);
    expect((await usesOf(s.kernel, s.sam)).agents).toBe(true);
    expect((await usesOf(s.kernel, s.priya)).agents).toBe(false);
  });

  test("shows access to people who have nothing yet, and requests to who decides", async () => {
    const s = await setup((def) => {
      const app = plain(def);
      const vendors = app.resources.vendors as ResourceDef;
      const edit = { fields: ["name"], access: ["support"], approval: { by: ["finance"] } };
      return { ...app, resources: { vendors: { ...vendors, edit } } };
    });
    expect((await usesOf(s.kernel, s.sam)).requests).toBe(true);
    expect((await usesOf(s.kernel, s.priya)).requests).toBe(true);
    const ana = await s.kernel.store.people.byEmail("ana@acme.test");
    expect(ana && (await usesOf(s.kernel, ana))).toMatchObject({ requests: false, access: true });
  });

  test("an app that defines approvals and agents shows them from the start", async () => {
    expect(await usesOf(t.kernel, t.sam)).toMatchObject({ requests: false, agents: true });
    expect(await usesOf(t.kernel, t.priya)).toMatchObject({ requests: true, agents: true });
  });
});
