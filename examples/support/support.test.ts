import { beforeAll, describe, expect, test } from "bun:test";
import { pglite } from "unchained/pglite";
import { emptyDatabase } from "../../packages/unchained/test/empty-database.ts";
import { open, start } from "../../packages/unchained/test/example.ts";
import { people, supportApp } from "./app.ts";
import { fill } from "./sample-data.ts";

type Someone = Awaited<ReturnType<Awaited<ReturnType<typeof open>>["as"]>>;
let app: Awaited<ReturnType<typeof open>>;
let mina: Someone;
let jonas: Someone;
let ada: Someone;

beforeAll(async () => {
  const db = pglite(await emptyDatabase());
  await fill(db);
  app = await open(supportApp(db), people);
  [mina, jonas, ada] = await Promise.all([app.as("mina"), app.as("jonas"), app.as("ada")]);
}, 30_000);

const first = async (resource: string, filters = {}) => {
  const [found] = await mina.list(resource, { filters });
  if (!found) throw new Error(`No ${resource} like that`);
  return found;
};

test("starts from an empty folder", async () => {
  const { said, status, me } = await start(`${import.meta.dir}/main.ts`, "mina@support.test");
  expect(said).toContain("Support is running");
  expect(status).toBe(200);
  expect(me.resources.map((r: { label: string }) => r.label)).toContain("Customers");
}, 30_000);

describe("a customer", () => {
  test("is found by email, with what belongs to them", async () => {
    const note = await first("notes");
    const customer = await mina.get("customers", String(note.values.user_id));
    const [found] = await mina.list("customers", { search: customer.email });
    expect(found?.values.name).toBe(customer.name);
    const notes = await mina.list("notes", { filters: { user_id: String(customer.id) } });
    expect(notes.length).toBeGreaterThan(0);
  });

  test("keeps their password to themselves, and their phone number from most", async () => {
    const { id } = await first("customers", { status: "active" });
    expect(Object.keys(await jonas.get("customers", id))).not.toContain("password_hash");
    const all = await jonas.list("customers", { limit: 50 });
    const reachable = all.find((c) => c.values.phone !== null)?.id as string;
    expect((await jonas.get("customers", reachable)).phone).toStartWith("+1 555");
    expect((await mina.get("customers", reachable)).phone).not.toContain("555");
  });

  test("can be corrected, noted, deactivated and brought back", async () => {
    const { id } = await first("customers", { status: "active" });
    await mina.run("customers", id, "edit", { email: "corrected@example.test" });
    expect((await mina.get("customers", id)).email).toBe("corrected@example.test");

    await mina.run("customers", id, "add_note", { topic: "account", body: "Fixed a typo." });
    const notes = await mina.list("notes", { search: "Fixed a typo" });
    expect(notes.map((n) => [n.values.user_id, n.values.author])).toEqual([[id, "Mina Sol"]]);

    await mina.run("customers", id, "deactivate");
    expect((await mina.get("customers", id)).status).toBe("deactivated");
    expect(await mina.offered("customers", id)).not.toContain("deactivate");
    await mina.run("customers", id, "reactivate");
    expect((await mina.get("customers", id)).status).toBe("active");
  });

  test("can only be changed in the fields that are listed", async () => {
    const { id } = await first("customers");
    await expect(mina.run("customers", id, "edit", { role: "owner" })).rejects.toThrow();
  });
});

describe("a credit", () => {
  const balance = async (id: string) => Number((await mina.get("workspaces", id)).credit_balance);

  test("up to the limit is given at once", async () => {
    const { id } = await first("workspaces", { credit_balance: "0" });
    const given = await mina.run("workspaces", id, "give_credit", { amount: 100, note: "Sorry" });
    expect(given.status).toBe("done");
    expect(await balance(id)).toBe(100);
    expect(await mina.list("credits", { filters: { workspace_id: id } })).toHaveLength(1);
  });

  test("can name an invoice, but only one of theirs", async () => {
    // Without credit yet, because more would need a lead.
    const without = await mina.list("workspaces", {
      ...{ filters: { credit_balance: "0" }, limit: 100 },
    });
    const invoice = await first("invoices", { workspace_id: { in: without.map((w) => w.id) } });
    const workspace = String(invoice.values.workspace_id);
    const give = (id: string, invoice_id: string) =>
      mina.run("workspaces", id, "give_credit", { amount: 5, note: "Sorry", invoice_id });
    await give(workspace, invoice.id);
    const [credit] = await mina.list("credits", { filters: { invoice_id: invoice.id } });
    expect(credit?.values).toMatchObject({ workspace_id: workspace, given_by: "Mina Sol" });
    const name = { not: String(credit?.links.workspace_id?.title) };
    const other = await first("workspaces", { credit_balance: "0", name });
    await expect(give(other.id, invoice.id)).rejects.toThrow("another workspace");
    await expect(give(workspace, crypto.randomUUID())).rejects.toThrow("For an invoice: not found");
  });

  test("above it waits for a lead, who can't approve their own", async () => {
    const { id } = await first("workspaces", { credit_balance: "0" });
    const large = { amount: 100.5, note: "For the outage" };
    const asked = await mina.run("workspaces", id, "give_credit", large);
    if (asked.status !== "pending") throw new Error("It should wait");
    expect(await balance(id)).toBe(0);
    await expect(mina.approve(asked.proposal)).rejects.toThrow("Someone else");
    await expect(ada.approve(asked.proposal)).rejects.toThrow("can't decide");
    await jonas.approve(asked.proposal);
    expect(await balance(id)).toBe(100.5);

    const own = await jonas.run("workspaces", id, "give_credit", large);
    if (own.status !== "pending") throw new Error("It should wait");
    await expect(jonas.approve(own.proposal)).rejects.toThrow("Someone else");
    expect(await balance(id)).toBe(100.5);
  });

  test("in small parts waits too, and only whole cents count", async () => {
    const { id } = await first("workspaces", { credit_balance: "0" });
    const give = (amount: number) =>
      mina.run("workspaces", id, "give_credit", { amount, note: "Sorry" });
    expect((await give(60)).status).toBe("done");
    expect((await give(60)).status).toBe("pending");
    expect(await balance(id)).toBe(60);
    await expect(give(0.001)).rejects.toThrow("whole cents");
  });
});

test("a feature is turned on for one workspace, also if it was off before", async () => {
  const { values } = await first("features", { enabled: "false" });
  const workspace = String(values.workspace_id);
  const input = { feature: values.feature };
  await mina.run("workspaces", workspace, "turn_on_feature", input);
  const now = await mina.list("features", { filters: { workspace_id: workspace } });
  expect(now.map((f) => [f.values.feature, f.values.enabled])).toEqual([[values.feature, true]]);
});

describe("a subscription", () => {
  test("gets a longer trial, but not without end", async () => {
    const [soon] = await mina.list("subscriptions", {
      filters: { status: "trialing" },
      sort: "trial_ends_on",
    });
    const id = soon?.id as string;
    const before = new Date(String(soon?.values.trial_ends_on)).getTime();
    await mina.run("subscriptions", id, "extend_trial", { days: 7 });
    const after = new Date(String((await mina.get("subscriptions", id)).trial_ends_on)).getTime();
    expect(after - before).toBe(7 * 86_400_000);
    await expect(mina.run("subscriptions", id, "extend_trial", { days: 30 })).rejects.toThrow(
      "30 days",
    );
    const paying = await first("subscriptions", { status: "active" });
    expect(await mina.offered("subscriptions", paying.id)).not.toContain("extend_trial");
  });

  test("gets the price of its new plan", async () => {
    const { id, values } = await first("subscriptions", { status: "active" });
    const { actions } = await app.kernel.records.get(mina.human, "subscriptions", id);
    const { plan, seats } = values;
    expect(actions.find((a) => a.key === "change_plan")?.start).toEqual({ plan, seats });
    await mina.run("subscriptions", id, "change_plan", { plan: "business", seats: 4 });
    expect(await mina.get("subscriptions", id)).toMatchObject({ plan: "business", seats: 4 });
    expect(Number((await mina.get("subscriptions", id)).monthly_price)).toBe(116);
  });
});

test("the dashboard has something to show in every part", async () => {
  const { widgets } = await mina.dashboard("today");
  for (const w of widgets) {
    if (w.kind === "error") throw new Error(`${w.label}: ${w.message}`);
    if (w.kind === "number") expect(Number(w.value)).toBeGreaterThan(0);
    else expect(w.rows.length).toBeGreaterThan(1);
  }
});

test("only a lead downloads invoices and reads the whole log", async () => {
  const file = { format: "csv", reason: "For the accountants" } as const;
  const { kernel } = app;
  await expect(kernel.records.export(mina.human, "invoices", {}, file)).rejects.toThrow();
  await kernel.records.export(jonas.human, "invoices", {}, file);
  await expect(kernel.auditLog(mina.human)).rejects.toThrow();
  expect((await kernel.auditLog(jonas.human)).length).toBeGreaterThan(0);
});

test("an agent can only ask, and never for closing an account", async () => {
  const { kernel } = app;
  const resources = ["customers", "subscriptions"];
  const { token } = await kernel.createAgent(mina.human, {
    ...{ name: "Helper", resources, canPropose: true, days: 1 },
  });
  const agent = await kernel.store.agents.byToken(token);
  if (!agent) throw new Error("No agent");
  const reason = "The customer asked for this";
  const { id } = await first("customers", { status: "active" });
  const { version } = await kernel.records.get(agent, "customers", id);
  const body = { version, reason };
  const asked = { ...body, input: { name: "New Name" } };
  expect((await kernel.actions.run(agent, "customers", id, "edit", asked)).status).toBe("pending");
  await expect(kernel.actions.run(agent, "customers", id, "deactivate", body)).rejects.toThrow();
});
