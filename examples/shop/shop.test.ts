import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { service } from "unchained";
import { pglite } from "unchained/pglite";
import { emptyDatabase } from "../../packages/unchained/test/empty-database.ts";
import { open, start } from "../../packages/unchained/test/example.ts";
import { people, shopApp } from "./app.ts";
import { LOSES_ANSWER, startFakePayments } from "./fake-payments.ts";
import { fill } from "./sample-data.ts";

type Someone = Awaited<ReturnType<Awaited<ReturnType<typeof open>>["as"]>>;
let app: Awaited<ReturnType<typeof open>>;
let bo: Someone;
let carmen: Someone;
const fake = startFakePayments();
afterAll(() => fake.stop());

beforeAll(async () => {
  const db = pglite(await emptyDatabase());
  await fill(db);
  const payments = service({ name: "Payments", url: fake.url, problem: (body) => body?.error });
  app = await open(shopApp(db, payments), people);
  [bo, carmen] = await Promise.all([app.as("bo"), app.as("carmen")]);
}, 30_000);

const first = async (resource: string, filters = {}) => {
  const [found] = await bo.list(resource, { filters });
  if (!found) throw new Error(`No ${resource} like that`);
  return found;
};

test("starts from an empty folder", async () => {
  const { said, status, me } = await start(`${import.meta.dir}/main.ts`, "bo@shop.test");
  expect(said).toContain("Shop is running");
  expect(status).toBe(200);
  expect(me.resources.map((r: { label: string }) => r.label)).toContain("Orders");
}, 30_000);

describe("a refund", () => {
  const refundsOf = (order: string) => bo.list("refunds", { filters: { order_id: order } });
  /** An order nobody had a refund for, worth this much at least. */
  const paidFor = (least: string) =>
    first("orders", { status: "delivered", refunded: "0", total: { gte: least } });

  test("of a part is sent, and written down with its number", async () => {
    const { id } = await paidFor("100");
    const done = await bo.run("orders", id, "refund", { amount: 20.5, cause: "late" });
    expect(done).toMatchObject({ status: "done", message: expect.stringContaining("$20.50") });
    const sent = [...fake.done.values()].at(-1);
    expect(sent?.amount).toBe(20.5);
    expect(await bo.get("orders", id)).toMatchObject({ refunded: "20.50", status: "delivered" });
    const [refund] = await refundsOf(id);
    expect(refund?.values).toMatchObject({
      ...{ payment_refund_id: sent?.id, requested_by: "Bo Arden" },
    });
  });

  test("never adds up to more than was paid", async () => {
    const { id, values } = await first("orders", {
      status: "delivered",
      refunded: "0",
      total: { lt: "200" },
    });
    const total = Number(values.total);
    await bo.run("orders", id, "refund", { amount: 1, cause: "late" });
    const rest = { amount: total, cause: "returned" };
    const sent = fake.done.size;
    await expect(bo.run("orders", id, "refund", rest)).rejects.toThrow("left to refund");
    expect(fake.done.size).toBe(sent);
    expect(await refundsOf(id)).toHaveLength(1);

    await bo.run("orders", id, "refund", { amount: total - 1, cause: "returned" });
    expect((await bo.get("orders", id)).status).toBe("refunded");
    expect(await bo.offered("orders", id)).not.toContain("refund");
  });

  test("above the limit waits for a manager", async () => {
    const { id } = await paidFor("300");
    const asked = await bo.run("orders", id, "refund", { amount: 250, cause: "damaged" });
    if (asked.status !== "pending") throw new Error("It should wait");
    expect(await refundsOf(id)).toHaveLength(0);
    await expect(bo.approve(asked.proposal)).rejects.toThrow("Someone else");
    await carmen.approve(asked.proposal);
    expect(await refundsOf(id)).toHaveLength(1);
  });

  test("in small parts waits too, once they add up to more than the limit", async () => {
    const { id } = await paidFor("300");
    const part = { amount: 100, cause: "late" };
    for (let i = 0; i < 2; i++)
      expect((await bo.run("orders", id, "refund", part)).status).toBe("done");
    expect((await bo.run("orders", id, "refund", { ...part, amount: 0.01 })).status).toBe(
      "pending",
    );
    expect(await bo.get("orders", id)).toMatchObject({ refunded: "200.00" });
  });

  test("is in whole cents", async () => {
    const { id } = await paidFor("100");
    const sent = fake.done.size;
    for (const amount of [0.001, 10.005]) {
      const run = bo.run("orders", id, "refund", { amount, cause: "late" });
      await expect(run).rejects.toThrow("whole cents");
    }
    expect(fake.done.size).toBe(sent);
  });

  test("whose answer got lost can be tried again, and is paid once", async () => {
    const { id } = await paidFor("100");
    const sent = fake.done.size;
    const input = { amount: LOSES_ANSWER, cause: "late" };
    await expect(bo.run("orders", id, "refund", input)).rejects.toThrow("may or may not");
    await expect(bo.run("orders", id, "refund", input)).rejects.toThrow("Settle that one first");
    expect(await refundsOf(id)).toHaveLength(0);
    const [call] = await app.kernel.unsettled.list(bo.human);
    await app.kernel.unsettled.retry(bo.human, call?.id ?? "");
    expect(fake.done.size).toBe(sent + 1);
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await bo.get("orders", id)).toMatchObject({ refunded: "4.04" });
  });
});

describe("an order", () => {
  test("is shipped once, and its address can't change after that", async () => {
    const { id } = await first("orders", { status: "paid" });
    await bo.run("orders", id, "edit", { shipping_address: "9 New Street, Ghent, BE" });
    await bo.run("orders", id, "ship", { tracking_code: "TRK123456" });
    expect(await bo.get("orders", id)).toMatchObject({
      ...{ status: "shipped", tracking_code: "TRK123456" },
      shipping_address: "9 New Street, Ghent, BE",
    });
    const offered = await bo.offered("orders", id);
    for (const action of ["ship", "edit", "cancel"]) expect(offered).not.toContain(action);
    const elsewhere = { shipping_address: "10 Other Street, Ghent, BE" };
    await expect(bo.run("orders", id, "edit", elsewhere)).rejects.toThrow();
  });
});

test("the warehouse only sees orders to send, and those it sent lately", async () => {
  const wim = await app.as("wim");
  const orders = await wim.list("orders", { limit: 100 });
  expect(new Set(orders.map((o) => o.values.status))).toEqual(new Set(["paid", "shipped"]));
  const month = Date.now() - 30 * 86_400_000;
  for (const { values } of orders.filter((o) => o.values.status === "shipped")) {
    expect(Date.parse(String(values.placed_at))).toBeGreaterThan(month - 60_000);
  }
  const delivered = await first("orders", { status: "delivered" });
  await expect(wim.get("orders", delivered.id)).rejects.toThrow("Not found");
  const [paid] = await wim.list("orders", { filters: { status: "paid" } });
  const id = paid?.id as string;
  expect(await wim.offered("orders", id)).toEqual(["ship"]);
  await wim.run("orders", id, "ship", { tracking_code: "TRK7654321" });
  await expect(wim.list("customers")).rejects.toThrow();
});

describe("a product", () => {
  test("starts as a draft, and a manager publishes, prices and hides it", async () => {
    const input = { name: "Elm coat rack", sku: "FUR-900", category: "furniture", price: "59.95" };
    const made = await app.kernel.actions.create(bo.human, "products", {
      ...{ input, reason: "New this season" },
    });
    const id = made.status === "done" ? (made.record as string) : "";
    expect((await bo.get("products", id)).status).toBe("draft");
    await expect(bo.run("products", id, "publish")).rejects.toThrow();
    await expect(bo.run("products", id, "edit", { price: "1" })).rejects.toThrow();
    await carmen.run("products", id, "publish");
    await carmen.run("products", id, "edit", { price: "64.95" });
    expect(await bo.get("products", id)).toMatchObject({ status: "active", price: "64.95" });
    await carmen.run("products", id, "archive");
    expect((await bo.get("products", id)).status).toBe("hidden");
  });

  test("gets its new price from a file, if a manager imports it", async () => {
    const [product] = await bo.list("products", { filters: { category: "kitchen" } });
    const price = String(Number(product?.values.price) + 1);
    const row = { row: 2, values: [String(product?.values.sku), price] };
    const file = { mode: "update" as const, key: "sku", columns: ["sku", "price"], rows: [row] };
    await expect(app.kernel.imports.check(bo.human, "products", file)).rejects.toThrow();
    const checked = await app.kernel.imports.check(carmen.human, "products", file);
    const version = checked.rows[0]?.version ?? null;
    const body = { file: { ...file, rows: [{ ...row, version }] }, reason: "New price list" };
    const done = await app.kernel.imports.run(carmen.human, "products", body);
    expect(done).toEqual({ status: "done", create: 0, update: 1 });
    expect(Number((await bo.get("products", product?.id ?? "")).price)).toBe(Number(price));
  });

  test("keeps count of every change in stock, and can't go below nothing", async () => {
    const { id } = await first("products", { stock: { gte: "10" } });
    const before = Number((await bo.get("products", id)).stock);
    await bo.run("products", id, "adjust_stock", { change: -3, cause: "damaged" });
    expect(Number((await bo.get("products", id)).stock)).toBe(before - 3);
    const [movement] = await bo.list("stock_movements", { filters: { product_id: id } });
    expect(movement?.values).toMatchObject({ change: -3, made_by: "Bo Arden" });
    const toomuch = { change: -before, cause: "count" };
    await expect(bo.run("products", id, "adjust_stock", toomuch)).rejects.toThrow("in stock");
  });
});

test("the dashboard has something to show in every part", async () => {
  const { widgets } = await bo.dashboard("overview");
  for (const w of widgets) {
    if (w.kind === "error") throw new Error(`${w.label}: ${w.message}`);
    if (w.kind === "number") expect(Number(w.value)).toBeGreaterThan(0);
    else expect(w.rows.length).toBeGreaterThan(1);
  }
});
