import { expect, setDefaultTimeout, test } from "bun:test";
import type { AppDef, Human, ResourceDef } from "../src/index.ts";
import { setup } from "./setup.ts";

setDefaultTimeout(30_000);
const reason = "Agreed with them by phone";
const titled =
  (title: ResourceDef["title"]) =>
  (def: AppDef): AppDef => {
    const { vendors, invoices } = def.resources as Record<string, ResourceDef>;
    // Only the lead sees every vendor.
    const scope = (h: Human): Record<string, string> =>
      h.roles.includes("finance_lead") ? {} : { country: "GB" };
    return {
      ...def,
      resources: {
        vendors: { ...(vendors as ResourceDef), scope },
        invoices: {
          ...({ ...invoices, import: undefined } as never as ResourceDef),
          title,
          edit: {
            ...{ fields: ["due_date"], access: ["finance", "finance_lead"] },
            approval: { by: ["finance"] },
          },
        },
      },
    };
  };

test("a request doesn't tell an approver the title of a record they can't see", async () => {
  const t = await setup(titled(["vendor_id", "number"]));
  const { rows } = await t.kernel.records.list(t.lena, "invoices", { limit: 100 });
  const visible = new Set(
    (await t.kernel.records.list(t.priya, "vendors", { limit: 100 })).rows.map((v) => v.id),
  );
  const row = rows.find((r) => !visible.has(String(r.values.vendor_id)));
  const vendor = row?.links.vendor_id?.title as string;
  expect(row?.title).toBe(`${vendor} · ${row?.values.number}`);
  const asked = await t.kernel.actions.run(t.lena, "invoices", row?.id as string, "edit", {
    ...{ version: row?.version, input: { due_date: "2030-02-03" }, reason },
  });
  if (asked.status !== "pending") throw new Error("It should wait");
  const view = await t.kernel.approvals.get(t.priya, asked.proposal);
  expect(view.title).toBe(String(row?.values.number));
  expect(JSON.stringify(view)).not.toContain(vendor);
  const notes = await t.kernel.notifications(t.priya);
  expect(JSON.stringify(notes)).not.toContain(vendor);
  // Whoever asked sees all of it.
  expect((await t.kernel.approvals.get(t.lena, asked.proposal)).title).toBe(row?.title as string);
});

test("a title that can't work stops the app from starting", async () => {
  const start = (title: ResourceDef["title"]) => expect(setup(titled(title))).rejects;
  await start([]).toThrow("at least one column");
  await start(["number", "nope"]).toThrow(`"nope" does not exist`);
  const secret = (def: AppDef): AppDef => ({
    ...def,
    resources: {
      ...def.resources,
      vendors: { ...def.resources.vendors, title: ["name", "bank_account"] } as ResourceDef,
    },
  });
  await expect(setup(secret)).rejects.toThrow("can't be a title");
});
