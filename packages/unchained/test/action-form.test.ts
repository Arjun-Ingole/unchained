import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { z } from "zod";
import { manifest } from "../src/core/manifest.ts";
import { type ActionDef, type AppDef, action, type Human, type ResourceDef } from "../src/index.ts";
import { setup } from "./setup.ts";

setDefaultTimeout(30_000);
const reason = "Asked for by the vendor";
const ALL = ["support", "finance", "finance_lead"];

const withActions =
  (resource: string, actions: ResourceDef["actions"], more: Partial<ResourceDef> = {}) =>
  (def: AppDef): AppDef => ({
    ...def,
    resources: {
      ...def.resources,
      [resource]: { ...def.resources[resource], ...more, actions } as ResourceDef,
    },
  });

const move = action({
  label: "Move",
  description: "To another vendor.",
  access: ALL,
  agents: "propose",
  input: z.object({ to: z.string().describe("New vendor"), why: z.string().optional() }),
  links: { to: "vendors" },
  approval: { by: ["finance_lead"], when: ({ input }) => input.why === "check" },
  run: ({ input, update }) => update({ vendor_id: input.to }),
});

describe("an action that picks a record", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  // Everyone but the lead only sees vendors in Britain.
  const lead = (h: Human) => h.roles.includes("finance_lead");
  beforeAll(async () => {
    const moving = withActions("invoices", { move });
    t = await setup((def) => {
      const { vendors } = def.resources;
      const scope = (h: Human): Record<string, string> => (lead(h) ? {} : { country: "GB" });
      return moving({
        ...def,
        resources: { ...def.resources, vendors: { ...(vendors as ResourceDef), scope } },
      });
    });
  });
  const vendor = async (country: string) =>
    (await t.kernel.records.list(t.lena, "vendors", { filters: { country } })).rows[0]?.id ?? "";
  const run = async (who: Parameters<typeof t.kernel.actions.run>[0], input: object) => {
    const { version } = await t.kernel.records.get(who, "invoices", "1");
    return t.kernel.actions.run(who, "invoices", "1", "move", { input, version, reason });
  };

  test("offers that resource's records in its form, or isn't offered", async () => {
    const form = (who: Human) =>
      manifest(t.kernel, who)
        .find((r) => r.name === "invoices")
        ?.actions.find((a) => a.key === "move");
    expect(form(t.priya)?.fields[0]).toMatchObject({ name: "to", link: "vendors" });
    const blind: Human = { ...t.priya, roles: ["elsewhere"] };
    expect(form(blind)).toBeUndefined();
  });

  test("refuses what the person can't see, also when it would wait for approval", async () => {
    const [near, far] = [await vendor("GB"), await vendor("DE")];
    await expect(run(t.priya, { to: far })).rejects.toThrow("New vendor: not found");
    await expect(run(t.priya, { to: far, why: "check" })).rejects.toThrow("New vendor: not found");
    expect((await run(t.priya, { to: near })).status).toBe("done");
  });

  test("shows an approver what was picked", async () => {
    const near = await vendor("GB");
    const asked = await run(t.priya, { to: near, why: "check" });
    if (asked.status !== "pending") throw new Error("It should wait");
    const view = await t.kernel.approvals.get(t.lena, asked.proposal);
    expect(view.links.input).toMatchObject({ to: { resource: "vendors", id: near } });
    await t.kernel.approvals.decide(t.lena, asked.proposal, true);
  });

  test("keeps agents to the resources they were given", async () => {
    const near = await vendor("GB");
    const { actor } = await t.agent(t.priya, ["invoices"]);
    await expect(run(actor, { to: near })).rejects.toThrow("New vendor: not found");
    const { actor: both } = await t.agent(t.priya, ["invoices", "vendors"]);
    await expect(run(both, { to: await vendor("DE") })).rejects.toThrow("New vendor: not found");
    expect((await run(both, { to: near })).status).toBe("pending");
  });
});

test("the app doesn't start when an action's links can't work", async () => {
  const refused = (change: Partial<ActionDef>) => {
    const def = { ...(move as ActionDef), ...change } as ActionDef;
    return expect(setup(withActions("invoices", { move: def }))).rejects;
  };
  await refused({ links: { to: "nowhere" } }).toThrow("unknown resource");
  await refused({ links: { from: "vendors" } }).toThrow("isn't in its input");
  await refused({ masked: ["to"], agents: "never" }).toThrow("is hidden");
  const input = z.object({ to: z.array(z.string()) });
  await refused({ input }).toThrow("has to be a text or a number");
  const named = { input: z.object({ vendor_id: z.string() }), links: { vendor_id: "invoices" } };
  await refused(named).toThrow("is a link to");
});

test("a form starts with what the record has, but never with something hidden", async () => {
  const seen: unknown[] = [];
  const contact = action({
    ...{ label: "Contact", description: "Writes to them.", access: ALL },
    input: z.object({ email: z.string(), token: z.string(), account: z.string().optional() }),
    masked: ["token"],
    start: (r) => {
      seen.push(Object.keys(r));
      return { email: r.email, token: "t-1", account: r.bank_account, other: 1 } as object;
    },
    run: async () => {},
  });
  const broken = action({
    ...{ label: "Broken", description: "Fails to start.", access: ALL },
    input: z.object({ note: z.string() }),
    start: () => {
      throw new Error("no start");
    },
    run: async () => {},
  });
  const t = await setup(withActions("vendors", { contact, broken }));
  // Even for someone who sees the bank account.
  const { values, actions } = await t.kernel.records.get(t.lena, "vendors", "1");
  const start = (key: string) => actions.find((a) => a.key === key)?.start;
  expect(values.bank_account).not.toContain("••");
  expect(start("contact")).toEqual({ email: values.email });
  expect(seen[0]).not.toContain("bank_account");
  expect(start("broken")).toEqual({});
});
