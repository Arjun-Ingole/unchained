import { expect, test } from "bun:test";
import { z } from "zod";
import { action, type Human } from "../src/index.ts";
import { activityOf } from "../src/ui/features/records/activity.ts";
import type { AuditEntry } from "../src/ui/lib/types.ts";
import { setup } from "./setup.ts";

const reason = "Found while checking the books";
const bill = action({
  label: "Add a bill",
  description: "Adds an invoice from this vendor.",
  access: ["finance", "finance_lead"],
  input: z.object({ number: z.string(), amount: z.number() }),
  approval: { by: ["finance_lead"], when: ({ input }) => Number(input.amount) > 100 },
  run: async ({ record, input, insert }) => {
    await insert("invoices", {
      ...input,
      vendor_id: record.id,
      currency: "USD",
      due_date: "2030-01-01",
    });
  },
});
const stray = action({
  ...{ label: "Stray", description: "Adds to nothing we know.", access: ["finance"] },
  run: async ({ insert }) => {
    await insert("$endpoint", {});
  },
});
const s = await setup((def) => ({
  ...def,
  resources: {
    ...def.resources,
    invoices: { ...(def.resources.invoices as never as object), read: ["finance"] } as never,
    vendors: { ...def.resources.vendors, actions: { bill, stray } } as never,
  },
  dashboards: {},
  pages: {},
  endpoints: {},
}));
const { kernel, priya, lena, sam } = s;
const run = async (h: Human, key: string, input?: object) => {
  const [vendor] = (await kernel.records.list(h, "vendors")).rows;
  const { id, version } = vendor as { id: string; version: string };
  return { id, ...(await kernel.actions.run(h, "vendors", id, key, { version, input, reason })) };
};

test("what an action added is only named to people who may read that", async () => {
  const { id } = await run(priya, "bill", { number: "INV-77001", amount: 5 });
  const [seen] = await kernel.records.history(priya, "vendors", id);
  const [invoice] = (await kernel.records.list(priya, "invoices", { search: "INV-77001" })).rows;
  expect(seen?.added).toEqual([{ resource: "invoices", record: invoice?.id as string }]);
  const [hidden] = await kernel.records.history(sam, "vendors", id);
  expect(hidden?.kind).toBe("succeeded");
  expect(JSON.stringify(hidden)).not.toContain("invoices");
});

test("a request that is approved tells its requester once, about the change itself", async () => {
  const asked = await run(priya, "bill", { number: "INV-77002", amount: 500 });
  if (asked.status !== "pending") throw new Error("It should wait");
  await kernel.approvals.decide(lena, asked.proposal, true);
  const about = (await s.audit()).filter((e) => e.kind === "succeeded" && e.approvedBy);
  expect(about.map((e) => [e.resource, e.action, e.proposal])).toEqual([
    ["invoices", "create", undefined],
    ["vendors", "bill", asked.proposal],
  ]);
});

test("an action can't add to something that isn't a resource", async () => {
  await expect(run(priya, "stray")).rejects.toThrow("can't add to");
});

test("activity shows what an action was given, unless its changes say so already", () => {
  const entry = (kind: string, more: Partial<AuditEntry>): AuditEntry =>
    ({ seq: 1, at: "", kind, actor: { kind: "human", id: "a", name: "A" }, ...more }) as never;
  const given = (action: string, input: object, changes: object = {}) => {
    const [item] = activityOf([
      entry("succeeded", { operation: "1", action, changes: changes as never }),
      entry("started", { operation: "1", action, input }),
    ]);
    return item?.kind === "entry" ? item.given : null;
  };
  expect(given("turn_on", { feature: "api" })).toEqual({ feature: "api" });
  const moved = { plan: { from: "free", to: "team" }, seats: { from: 1, to: 4 } };
  expect(given("change_plan", { plan: "team", seats: "4", note: "Hi" }, moved)).toEqual({
    note: "Hi",
  });
  expect(given("edit", { price: "1.50" }, { price: { from: "1", to: "1.5" } })).toEqual({});
  const masked = { pin: { from: "••••••", to: "•••••• (changed)" } };
  expect(given("set_pin", { pin: "••••••" }, masked)).toEqual({});
  const [asked] = activityOf([entry("proposed", { action: "edit", input: { name: "B" } })]);
  expect(asked?.kind === "entry" && asked.given).toEqual({ name: "B" });
});
