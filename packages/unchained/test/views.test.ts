import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Human } from "../src/core/define.ts";
import { createHandler } from "../src/server/index.ts";
import { browser } from "./browser.ts";
import { ORIGIN, setup } from "./setup.ts";

setDefaultTimeout(30_000);

let t: Awaited<ReturnType<typeof setup>>;
let ana: Human;
beforeAll(async () => {
  t = await setup((def) => ({
    ...def,
    admins: ["finance_lead"],
    resources: {
      ...def.resources,
      invoices: {
        ...(def.resources.invoices as (typeof def.resources)[string]),
        read: ["finance", "finance_lead"],
      },
    },
  }));
  ana = t.lena;
});
const view = (over: object = {}) => ({
  ...{ name: "Held", shared: false, query: "f.status=on_hold", columns: null },
  ...over,
});
const names = async (h: Human) => (await t.kernel.views.list(h)).map((v) => v.name);

describe("saved views", () => {
  test("are private until shared, and then only for people who can read the list", async () => {
    const { id } = await t.kernel.views.create(t.priya, "invoices", view());
    expect(await names(t.priya)).toEqual(["Held"]);
    expect(await names(ana)).toEqual([]);
    await expect(t.kernel.views.update(ana, id, { name: "Mine" })).rejects.toMatchObject({
      code: "not_found",
    });
    await t.kernel.views.update(t.priya, id, { shared: true });
    expect(await t.kernel.views.list(ana)).toMatchObject([{ name: "Held", by: "Priya Nair" }]);
    // Sam can't read invoices here, so a view of them doesn't exist either.
    expect(await names(t.sam)).toEqual([]);
    await expect(t.kernel.views.create(t.sam, "invoices", view())).rejects.toMatchObject({
      code: "not_found",
    });
    for (const change of [
      () => t.kernel.views.update(t.sam, id, { name: "Taken over" }),
      () => t.kernel.views.remove(t.sam, id),
      () => t.kernel.views.arrange(t.sam, "invoices", [id], id),
    ]) {
      await expect(change()).rejects.toMatchObject({ code: "not_found" });
    }
    await t.kernel.views.remove(t.priya, id);
  });

  test("can only be changed by their maker, or by an admin once shared", async () => {
    const { id } = await t.kernel.views.create(t.sam, "vendors", view({ query: "", shared: true }));
    await expect(t.kernel.views.remove(t.priya, id)).rejects.toMatchObject({ code: "forbidden" });
    expect(await t.kernel.views.list(t.priya)).toMatchObject([{ canEdit: false }]);
    await t.kernel.views.update(ana, id, { name: "Tidied" });
    expect(await names(t.sam)).toEqual(["Tidied"]);
    await t.kernel.views.remove(ana, id);
  });

  test("refuse what a list would refuse, and never name a hidden column", async () => {
    const bad = [
      view({ name: "  " }),
      view({ name: "x".repeat(61) }),
      view({ query: "f.bank_account=TEST-40210" }),
      view({ query: "f.nothing=1" }),
      view({ query: "f-like.name=1" }),
      view({ query: "sort=bank_account" }),
      view({ query: `search=${"x".repeat(5000)}` }),
      view({ query: "", columns: ["secret_column"] }),
    ];
    for (const v of bad) {
      await expect(t.kernel.views.create(t.priya, "vendors", v)).rejects.toMatchObject({
        code: "invalid",
      });
    }
    const odd = view({ query: "offset=50&evil=1&sort=name&f.status=active", columns: ["name"] });
    const { id } = await t.kernel.views.create(t.priya, "vendors", odd);
    expect(await t.kernel.views.list(t.priya)).toMatchObject([
      { query: "f.status=active&sort=name&dir=asc" },
    ]);
    await t.kernel.views.remove(t.priya, id);
  });

  test("have an order and a first one for each person", async () => {
    const make = async (name: string) =>
      (await t.kernel.views.create(t.priya, "vendors", view({ name, query: "", shared: true }))).id;
    const [a, b, c] = [await make("A"), await make("B"), await make("C")];
    await t.kernel.views.arrange(t.priya, "vendors", [c, "unknown", a, b], b);
    expect(await names(t.priya)).toEqual(["C", "A", "B"]);
    expect((await t.kernel.views.list(t.priya)).find((v) => v.first)?.name).toBe("B");
    expect(await names(t.sam)).toEqual(["A", "B", "C"]);
    expect((await t.kernel.views.list(t.sam)).some((v) => v.first)).toBe(false);
    await expect(t.kernel.views.arrange(t.sam, "vendors", [], "unknown")).rejects.toMatchObject({
      code: "not_found",
    });
    await t.kernel.views.remove(t.priya, b);
    expect((await t.kernel.views.list(t.priya)).some((v) => v.first)).toBe(false);
  });

  test("work through the API", async () => {
    const assets = new Map();
    const handle = createHandler(t.kernel, { auth: { mode: "dev" }, origin: ORIGIN, assets });
    const priya = browser(handle);
    expect((await priya.get("/views")).status).toBe(401);
    await priya.login("priya");
    const made = await priya.post("/views", { resource: "invoices", ...view() });
    expect(made.status).toBe(200);
    expect((await priya.get("/views")).body).toContainEqual({
      ...{ ...view(), id: made.body.id, resource: "invoices", by: null },
      ...{ canEdit: true, first: false },
    });
    expect((await priya.del(`/views/${made.body.id}`)).status).toBe(200);
    expect((await priya.del(`/views/${made.body.id}`)).status).toBe(404);
  });
});
