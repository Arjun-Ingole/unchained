import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { AppDef, ResourceDef } from "../src/core/define.ts";
import { pglite } from "../src/db/pglite.ts";
import type { Db } from "../src/db/types.ts";
import { Kernel, sqlite } from "../src/index.ts";
import { emptyDatabase } from "./empty-database.ts";
import { SECRET, setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

const REASON = "Ticket was filed under the wrong vendor";

describe("several databases", () => {
  const withTickets = (tickets: Db) => (def: AppDef) => ({
    ...def,
    databases: { ...def.databases, support: tickets },
    resources: {
      ...def.resources,
      tickets: {
        label: "Tickets",
        db: "support",
        table: "desk.tickets",
        title: "subject",
        columns: ["subject", "vendor", "code"],
        links: { vendor: "vendors" },
        read: ["support"],
        create: { fields: ["subject", "vendor", "code"], access: ["support"] },
        edit: { fields: ["vendor", "code"], access: ["support"] },
      } satisfies ResourceDef,
    },
  });
  const open = async () => {
    const db = pglite(await emptyDatabase());
    await db.write(async (tx) => {
      await tx.query("CREATE SCHEMA desk");
      await tx.query(`CREATE TABLE desk.tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        subject text NOT NULL, vendor integer, code varchar(3))`);
      await tx.query(
        "INSERT INTO desk.tickets (subject, vendor) VALUES ('Late', 2), ('Lost', null)",
      );
    });
    return setup(withTickets(db));
  };

  test("link to each other, and check the other side on every change", async () => {
    const t = await open();
    const { rows } = await t.kernel.records.list(t.sam, "tickets", { sort: "subject" });
    expect(rows.map((r) => r.links.vendor?.title)).toEqual(["Halden Cloud", undefined]);
    const create = (vendor: string) =>
      t.kernel.actions.create(t.sam, "tickets", {
        input: { subject: "Broken", vendor },
        reason: REASON,
      });
    await expect(create("4040")).rejects.toMatchObject({ code: "invalid" });
    const made = await create("3");
    const id = made.status === "done" ? (made.record ?? "") : "";
    expect((await t.kernel.records.get(t.sam, "tickets", id)).links.vendor?.title).toBe(
      "Brightline Couriers",
    );
  });

  test("a value too long for its column is refused, not silently cut", async () => {
    const t = await open();
    const [row] = (await t.kernel.records.list(t.sam, "tickets")).rows;
    const run = t.kernel.actions.run(t.sam, "tickets", row?.id ?? "", "edit", {
      input: { code: "ABCDEF" },
      reason: REASON,
      version: row?.version,
    });
    await expect(run).rejects.toMatchObject({ code: "invalid" });
  });
});

test("Unchained's own records only go where every one of its guarantees holds", async () => {
  const system = sqlite(":memory:");
  const def = { name: "x", databases: {}, resources: {}, auditors: [] };
  await expect(Kernel.create(def, { system, secret: SECRET })).rejects.toThrow("in Postgres");
  await system.close();
});

describe("a read replica", () => {
  /** A copy that lags behind: same tables, but one vendor has an old name and status. */
  const open = async () => {
    const { seed } = await import("../../../examples/ops/seed.ts");
    const replica = pglite(await emptyDatabase());
    await seed(replica);
    await replica.write((tx) => tx.query("UPDATE vendors SET name = 'Old name' WHERE id = 1"));
    const readOnly: Db = {
      ...replica,
      write: () => {
        throw new Error("wrote to the replica");
      },
    };
    return setup((def) => ({
      ...def,
      databases: { main: { primary: def.databases.main as Db, replica: readOnly } },
    }));
  };

  test("serves lists, counts, choices, titles and exports", async () => {
    const t = await open();
    const filters = { name: "Old name" };
    expect((await t.kernel.records.list(t.sam, "vendors", { filters })).rows).toHaveLength(1);
    expect((await t.kernel.records.count(t.sam, "vendors", { filters })).count).toBe(1);
    expect(await t.kernel.records.choices(t.sam, "vendors", "old name")).toHaveLength(1);
    const q = { filters: { vendor_id: "1" }, limit: 1 };
    const [invoice] = (await t.kernel.records.list(t.sam, "invoices", q)).rows;
    expect(invoice?.links.vendor_id?.title).toBe("Old name");
    const file = await t.kernel.records.export(
      t.lena,
      "vendors",
      { filters },
      { format: "json", reason: REASON },
    );
    expect(file.rows).toBe(1);
  });

  test("is never trusted for a record, a change or an approval", async () => {
    const t = await open();
    const { rows } = await t.kernel.records.list(t.lena, "vendors", {
      filters: { name: "Old name" },
    });
    const real = await t.kernel.records.get(t.lena, "vendors", "1");
    expect(real.values.name).toBe("Northwind Paper");
    const edit = (version?: string) =>
      t.kernel.actions.run(t.sam, "vendors", "1", "edit", {
        input: { country: "CA" },
        reason: REASON,
        version,
      });
    await expect(edit(rows[0]?.version)).rejects.toMatchObject({ code: "conflict" });
    const { actor } = await t.agent(t.sam);
    await t.kernel.actions.run(actor, "vendors", "1", "edit", {
      input: { country: "FR" },
      reason: REASON,
      version: real.version,
    });
    expect((await t.kernel.approvals.list(t.sam))[0]).toMatchObject({
      stale: false,
      current: { name: "Northwind Paper" },
    });
    expect(await edit(real.version)).toEqual({ status: "done" });
  });

  test("of another kind of database stops the app from starting", async () => {
    const replica = sqlite(":memory:");
    const run = setup((def) => ({
      ...def,
      databases: { main: { primary: def.databases.main as Db, replica } },
    }));
    await expect(run).rejects.toThrow("another kind of database");
    await replica.close();
  });

  test("that lacks the table stops the app from starting", async () => {
    const replica = pglite(await emptyDatabase());
    const run = setup((def) => ({
      ...def,
      databases: { main: { primary: def.databases.main as Db, replica } },
    }));
    await expect(run).rejects.toThrow("on the replica");
  });
});
