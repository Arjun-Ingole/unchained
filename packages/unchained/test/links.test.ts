import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { AppDef, Human, ResourceDef } from "../src/core/define.ts";
import { manifest } from "../src/core/manifest.ts";
import type { Db } from "../src/db/types.ts";
import { emptyDatabase } from "./empty-database.ts";
import { setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

const REASON = "Invoice belongs to another vendor";
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup(editable());
});
/** Counts the queries sent to a database. */
function counted(db: Db) {
  const counter = { queries: 0 };
  const wrap =
    (run: Db["read"]): Db["read"] =>
    (fn) =>
      run((tx) =>
        fn({
          ...tx,
          query: (text, params) => {
            counter.queries++;
            return tx.query(text, params);
          },
        }),
      );
  return { db: { ...db, read: wrap(db.read), write: wrap(db.write) }, counter };
}
/** Lets finance change an invoice's vendor, and optionally changes who sees which vendors. */
function editable(vendors: Partial<ResourceDef> = {}) {
  return (def: AppDef): AppDef => ({
    ...def,
    resources: {
      vendors: { ...def.resources.vendors, ...vendors } as ResourceDef,
      invoices: {
        ...def.resources.invoices,
        edit: { fields: ["vendor_id"], access: ["finance"], agents: "propose" },
      } as ResourceDef,
    },
  });
}
const british = editable({
  scope: (h): Record<string, string> | null =>
    h.roles.includes("finance_lead") ? {} : { country: "GB" },
});

describe("linked records", () => {
  test("show their titles in lists and records", async () => {
    const { rows } = await t.kernel.records.list(t.sam, "invoices", { limit: 100 });
    for (const r of rows) {
      expect(r.links.vendor_id).toMatchObject({ resource: "vendors", id: r.values.vendor_id });
    }
    const one = await t.kernel.records.get(t.sam, "invoices", "1");
    expect(one.links).toEqual({
      vendor_id: { resource: "vendors", id: "2", title: "Halden Cloud" },
    });
  });

  test("take one query however long the list is", async () => {
    const { pglite } = await import("../src/db/postgres/pglite.ts");
    const { db, counter } = counted(pglite(await emptyDatabase()));
    const s = await setup(undefined, db);
    const cost = async (limit: number) => {
      counter.queries = 0;
      await s.kernel.records.list(s.sam, "invoices", { limit });
      return counter.queries;
    };
    expect(await cost(100)).toBe(await cost(1));
  });

  test("never reveal a title without the permission or outside the row scope", async () => {
    const s = await setup(british);
    const { rows } = await s.kernel.records.list(s.sam, "invoices", { limit: 100 });
    const titles = new Set(rows.flatMap((r) => r.links.vendor_id?.title ?? []));
    expect([...titles].sort()).toEqual([
      "Brightline Couriers",
      "Marlow Recruiting",
      "Oakfield Catering",
    ]);
    const groups = await s.kernel.records.aggregate(s.sam, "invoices", {
      measure: "count",
      groupBy: "vendor_id",
    });
    expect(groups.rows.filter((r) => r.title)).toHaveLength(3);

    const hidden = await setup(editable({ read: ["finance_lead"] }));
    expect((await hidden.kernel.records.get(hidden.sam, "invoices", "1")).links).toEqual({});
    const invoices = manifest(hidden.kernel, hidden.priya).find((r) => r.name === "invoices");
    expect(invoices?.columns.find((c) => c.name === "vendor_id")?.link).toBeUndefined();
    expect(invoices?.actions.some((a) => a.key === "edit")).toBe(false);
    expect(invoices?.create).toBeNull();

    const { actor } = await t.agent(t.priya, ["invoices"]);
    expect((await t.kernel.records.get(actor, "invoices", "1")).links).toEqual({});
  });

  test("list what points to a record through an ordinary filter", async () => {
    const vendors = manifest(t.kernel, t.sam).find((r) => r.name === "vendors");
    expect(vendors?.related).toEqual([
      { resource: "invoices", label: "Invoices", column: "vendor_id", columnLabel: "Vendor ID" },
    ]);
    const { rows } = await t.kernel.records.list(t.sam, "invoices", {
      filters: { vendor_id: "2" },
    });
    expect(rows).toHaveLength(7);
  });
});

describe("choosing a linked record", () => {
  test("offers only titles the person may see", async () => {
    expect(await t.kernel.records.choices(t.sam, "vendors", "halden")).toEqual([
      { id: "2", title: "Halden Cloud" },
    ]);
    const s = await setup(british);
    expect(await s.kernel.records.choices(s.sam, "vendors", "halden")).toEqual([]);
    expect(await s.kernel.records.choices(s.sam, "vendors")).toHaveLength(3);
    const outsider = { ...s.sam, roles: [] };
    await expect(s.kernel.records.choices(outsider, "vendors")).rejects.toMatchObject({
      code: "not_found",
    });
  });

  test("a hidden and a missing record are refused alike, on edit and create", async () => {
    const s = await setup(british);
    const edit = async (who: Human, vendor_id: string) => {
      const { version } = await s.kernel.records.get(who, "invoices", "2");
      const body = { input: { vendor_id }, reason: REASON, version };
      return s.kernel.actions.run(who, "invoices", "2", "edit", body);
    };
    const hidden = await edit(s.priya, "1").catch((e) => e);
    const missing = await edit(s.priya, "4040").catch((e) => e);
    expect(hidden.code).toBe("invalid");
    expect(hidden.message).toBe(missing.message);
    expect(await edit(s.priya, "3")).toEqual({ status: "done" });

    const input = { number: "N-1", vendor_id: "1", amount: "9000", currency: "USD" };
    const create = s.kernel.actions.create(s.priya, "invoices", {
      input: { ...input, due_date: "2027-02-02" },
      reason: REASON,
    });
    // Refused when asked, not only when approved.
    await expect(create).rejects.toMatchObject({ code: "invalid" });
  });

  test("access to the linked record is checked again at approval", async () => {
    let scope: Record<string, string> = {};
    const s = await setup(editable({ scope: () => scope }));
    const { actor } = await s.agent(s.priya);
    const { version } = await s.kernel.records.get(actor, "invoices", "1");
    const res = await s.kernel.actions.run(actor, "invoices", "1", "edit", {
      input: { vendor_id: "1" },
      reason: REASON,
      version,
    });
    const id = res.status === "pending" ? res.proposal : "";
    expect((await s.kernel.approvals.list(s.priya))[0]?.links).toMatchObject({
      current: { vendor_id: { title: "Halden Cloud" } },
      input: { vendor_id: { title: "Northwind Paper" } },
    });
    scope = { country: "GB" };
    await expect(s.kernel.approvals.decide(s.priya, id, true)).rejects.toMatchObject({
      code: "invalid",
    });
  });
});

test("a wrong link stops the app from starting", async () => {
  const broken = (links: Record<string, string>) =>
    setup((def) => ({
      ...def,
      resources: {
        ...def.resources,
        invoices: { ...def.resources.invoices, links } as ResourceDef,
      },
    }));
  await expect(broken({ vendor_id: "nope" })).rejects.toThrow('unknown resource "nope"');
  await expect(broken({ hidden: "vendors" })).rejects.toThrow("isn't in columns");
  await expect(broken({ number: "vendors" })).rejects.toThrow("but the key of");
});
