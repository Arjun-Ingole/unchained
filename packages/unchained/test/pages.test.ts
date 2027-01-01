import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Human } from "../src/core/define.ts";
import { endpoint, type Sql } from "../src/index.ts";
import { createHandler } from "../src/server/index.ts";
import { buildUi } from "../src/server/ui-build.ts";
import { ORIGIN, setup } from "./setup.ts";

const REASON = "Matched with the bank statement";
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup((def) => ({
    ...def,
    endpoints: {
      ...def.endpoints,
      sneaky_read: endpoint({
        ...{ label: "Sneaky", description: "Tries to write.", access: ["finance"] },
        uses: ["vendors"],
        run: ({ sql }) => sql`UPDATE vendors SET name = 'hacked'`,
      }),
      rename: endpoint({
        ...{ label: "Rename", description: "Renames a vendor.", access: ["finance"] },
        uses: ["vendors"],
        input: z.object({ id: z.string(), name: z.string(), pin: z.string().optional() }),
        masked: ["pin"],
        change: {},
        run: async ({ input, update }) => {
          await update("vendors", input.id, { name: input.name, bank_account: "NEW-SECRET" });
          if (input.name === "fail") throw new Error("internal detail");
        },
      }),
      escape: endpoint({
        ...{ label: "Escape", description: "Uses more than it says.", access: ["finance"] },
        uses: ["vendors"],
        change: {},
        run: ({ update }) => update("invoices", "1", { status: "paid" }),
      }),
      careful: endpoint({
        ...{ label: "Careful", description: "Needs two-factor.", access: ["finance"] },
        uses: ["vendors"],
        change: { mfa: true },
        run: async () => "done",
      }),
    },
  }));
});
const call = (
  who: Parameters<typeof t.kernel.endpoints.call>[0],
  name: string,
  body: object = {},
) => t.kernel.endpoints.call(who, name, { reason: REASON, ...body });
const unreconciled = async () => {
  const res = await call(t.priya, "unreconciled_invoices");
  return res.status === "done" ? (res.result as { id: string; number: string }[]) : [];
};
const entriesOf = (rows: { id: string; number: string }[]) => ({
  input: { entries: rows.map((r) => ({ invoice: r.number, reference: `BANK-${r.id}` })) },
});

describe("endpoints that read", () => {
  test("can't write, whatever their code does", async () => {
    await expect(call(t.priya, "sneaky_read")).rejects.toThrow(/read-only/);
  });

  test("look missing to people without the role or the resources", async () => {
    const cases: [Human, string][] = [
      [t.sam, "unreconciled_invoices"],
      [t.priya, "nope"],
      [{ ...t.priya, roles: ["intern"] }, "unreconciled_invoices"],
    ];
    for (const [who, name] of cases) {
      await expect(call(who, name)).rejects.toMatchObject({ code: "not_found" });
    }
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", record: "unreconciled_invoices" });
  });
});

describe("endpoints that change something", () => {
  test("need a reason and valid input", async () => {
    const entries = [{ invoice: "1", reference: "BANK-1" }];
    await expect(
      call(t.priya, "reconcile_invoices", { input: { entries }, reason: "no" }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      call(t.priya, "reconcile_invoices", { input: { entries: [] } }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  test("log who, why and each record's values before and after", async () => {
    const input = { id: "3", name: "Brightline", pin: "1234" };
    expect(await call(t.priya, "rename", { input })).toEqual({ status: "done", result: null });
    const entries = await t.audit();
    const started = entries.find((e) => e.kind === "started");
    expect(started).toMatchObject({ reason: REASON, record: "rename", input: { pin: "••••••" } });
    const [change] = await t.kernel.records.history(t.priya, "vendors", "3");
    expect(change).toMatchObject({
      ...{ kind: "succeeded", action: "rename", reason: REASON, operation: started?.operation },
      changes: { name: { from: "Brightline Couriers", to: "Brightline" } },
    });
    expect(JSON.stringify(entries)).not.toMatch(/1234|NEW-SECRET/);
  });

  test("undo everything on failure, and only touch the resources they declare", async () => {
    await expect(call(t.priya, "rename", { input: { id: "5", name: "fail" } })).rejects.toThrow();
    expect((await t.kernel.records.get(t.priya, "vendors", "5")).values.name).not.toBe("fail");
    expect((await t.audit()).find((e) => e.kind === "failed")).toMatchObject({
      detail: "Unexpected error",
    });
    await expect(call(t.priya, "escape")).rejects.toThrow("can't update");
  });

  test("ask for two-factor sign-in when they say so", async () => {
    await expect(call(t.priya, "careful")).rejects.toMatchObject({ code: "mfa_required" });
    expect(await call({ ...t.priya, mfa: true }, "careful")).toMatchObject({ result: "done" });
  });

  test("wait for approval by someone else, then run once", async () => {
    const rows = (await unreconciled()).slice(0, 11);
    const res = await call(t.priya, "reconcile_invoices", entriesOf(rows));
    const id = res.status === "pending" ? res.proposal : "";
    const before = (await t.count("payments")) ?? 0;
    const seen = (await t.kernel.approvals.list(t.lena)).find((p) => p.id === id);
    expect(seen).toMatchObject({ canDecide: true, actionLabel: "Record bank references" });
    expect((await t.kernel.approvals.list(t.sam)).some((p) => p.id === id)).toBe(false);
    await expect(t.kernel.approvals.decide(t.priya, id, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    const both = [0, 1].map(() => t.kernel.approvals.decide(t.lena, id, true));
    const results = await Promise.allSettled(both);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await t.count("payments")).toBe(before + 11);
    const done = (await t.audit()).find((e) => e.kind === "succeeded" && e.proposal === id);
    expect(done).toMatchObject({ actor: { name: "Priya Nair" }, approvedBy: "Lena Fischer" });
  });

  test("stop when the data they were based on changed, or access was lost", async () => {
    const ask = async () => {
      const res = await call(t.priya, "reconcile_invoices", entriesOf(await unreconciled()));
      return res.status === "pending" ? res.proposal : "";
    };
    const stale = await ask();
    const [first] = await unreconciled();
    await t.company.write((tx) =>
      tx.query("UPDATE invoices SET amount = amount + 1 WHERE id = $1::text::bigint", [first?.id]),
    );
    await expect(t.kernel.approvals.decide(t.lena, stale, true)).rejects.toMatchObject({
      code: "conflict",
    });
    const orphan = await ask();
    await t.kernel.store.people.setActive("priya@acme.test", false);
    await expect(t.kernel.approvals.decide(t.lena, orphan, true)).rejects.toMatchObject({
      code: "conflict",
    });
    await t.kernel.store.people.setActive("priya@acme.test", true);
  });

  test("agents only propose, and need every resource involved", async () => {
    const { actor } = await t.agent(t.priya, ["invoices", "vendors"]);
    const names = (a: typeof actor) => t.kernel.endpoints.list(a).map((e) => e.name);
    expect(names(actor)).toEqual(["unreconciled_invoices", "reconcile_invoices"]);
    expect(names((await t.agent(t.priya, ["invoices"], false)).actor)).toEqual([]);
    await expect(call(actor, "rename", { input: { id: "1", name: "x" } })).rejects.toMatchObject({
      code: "not_found",
    });
    const before = await t.count("payments");
    const res = await call(
      actor,
      "reconcile_invoices",
      entriesOf((await unreconciled()).slice(0, 1)),
    );
    expect(res.status).toBe("pending");
    expect(await t.count("payments")).toBe(before);
    await t.kernel.approvals.decide(t.priya, res.status === "pending" ? res.proposal : "", true);
    expect(await t.count("payments")).toBe((before ?? 0) + 1);
  });
});

test("unsafe or unclear definitions stop the app from starting", async () => {
  const base = { label: "X", description: "X", access: ["finance"], uses: ["vendors"] };
  const run = async () => null;
  const start = (x: object) => setup((def) => ({ ...def, ...x }));
  await expect(
    start({ endpoints: { x: { ...base, run, change: { approval: { by: ["finance_lead"] } } } } }),
  ).rejects.toThrow("change.basis");
  await expect(start({ endpoints: { x: { ...base, uses: [], run } } })).rejects.toThrow("uses");
  const page = (component: string) => ({
    pages: { x: { label: "X", read: ["finance"], component } },
  });
  await expect(start(page("./pages/x.tsx"))).rejects.toThrow("import.meta.resolve");
  await expect(start(page("/nope/x.tsx"))).rejects.toThrow("does not exist");
}, 30_000);

describe("pages", () => {
  test("only people with the role get a link, over the same API", async () => {
    const handle = createHandler(t.kernel, {
      ...{ auth: { mode: "dev" }, origin: ORIGIN, assets: new Map() },
    });
    const headers = { Origin: ORIGIN, "Content-Type": "application/json" };
    const post = (path: string, body: object, cookie = "") =>
      handle(
        new Request(`${ORIGIN}/api/${path}`, {
          ...{ method: "POST", headers: { ...headers, cookie }, body: JSON.stringify(body) },
        }),
      );
    const as = async (name: string) => {
      const res = await post("login", { email: `${name}@acme.test` });
      const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
      const me = await handle(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }));
      return { cookie, me: await me.json() };
    };
    const priya = await as("priya");
    expect(priya.me.pages).toEqual([expect.objectContaining({ name: "reconcile" })]);
    const sam = await as("sam");
    expect(sam.me.pages).toEqual([]);
    const path = "endpoints/unreconciled_invoices";
    expect((await post(path, {})).status).toBe(401);
    expect((await post(path, {}, sam.cookie)).status).toBe(404);
    expect(await (await post(path, {}, priya.cookie)).json()).toMatchObject({ status: "done" });
  });

  test("are bundled with one copy of React, their styles, and nothing inline", async () => {
    const dir = mkdtempSync(join(import.meta.dir, "page-"));
    try {
      const file = join(dir, "page.tsx");
      await Bun.write(
        file,
        `import { useState } from "react"; import { Button } from "unchained/ui";
         export default () => <Button className="mt-[137px]">{useState("marker-4711")[0]}</Button>;`,
      );
      const assets = await buildUi({ ...t.kernel.pages.files, extra: file });
      const text = async (path: string) => (await assets.get(path)?.body.text()) ?? "";
      const scripts = await Promise.all(
        [...assets.keys()].filter((p) => p.endsWith(".js")).map(text),
      );
      const styles = await Promise.all(
        [...assets.keys()].filter((p) => p.endsWith(".css")).map(text),
      );
      expect(scripts.filter((s) => s.includes("marker-4711"))).toHaveLength(1);
      expect(scripts.filter((s) => s.includes("react.transitional.element"))).toHaveLength(1);
      expect(styles.join("")).toContain("137px");
      expect(await text("/")).not.toMatch(/marker-4711|<style|<script(?![^>]*\ssrc=)/);
    } finally {
      rmSync(dir, { recursive: true });
    }
  }, 30_000);
});

describe("what agents get from an endpoint", () => {
  const base = { label: "X", description: "X", access: ["finance"], uses: ["vendors"] };
  const seen: unknown[] = [];
  const everything = z.object({ vendors: z.array(z.object({ id: z.string(), name: z.string() })) });
  const start = (x: object) =>
    setup((def) => ({ ...def, endpoints: { x: { ...base, agents: "read", ...x } as never } }));

  test("is only what the definition lists, and the code knows who is asking", async () => {
    const s = await start({
      output: everything,
      run: async ({ sql, agent }: { sql: Sql; agent: unknown }) => {
        seen.push(agent);
        return { vendors: await sql`SELECT id::text, name, bank_account AS iban FROM vendors` };
      },
    });
    const person = await s.kernel.endpoints.call(s.priya, "x", {});
    expect(JSON.stringify(person)).toContain("TEST-40210");
    const { actor, id } = await s.agent(s.priya, ["vendors"]);
    const agent = await s.kernel.endpoints.call(actor, "x", {});
    expect(JSON.stringify(agent)).toContain("Northwind Paper");
    expect(JSON.stringify(agent)).not.toMatch(/TEST-4|iban/);
    expect(seen).toEqual([null, { id, name: "Test agent" }]);
  });

  test("must be declared, completely and without sensitive columns", async () => {
    const run = async () => null;
    await expect(start({ run })).rejects.toThrow("output");
    await expect(start({ run, output: z.object({ bank_account: z.string() }) })).rejects.toThrow(
      'sensitive in "vendors"',
    );
    for (const open of [
      z.object({ rows: z.array(z.record(z.string(), z.string())) }),
      z.object({ rows: z.unknown() }),
      z.looseObject({ id: z.string() }),
      z.tuple([z.string()], z.any()),
    ]) {
      await expect(start({ run, output: open })).rejects.toThrow("every field");
    }
  }, 30_000);

  test("is never the raw answer when it doesn't fit the definition", async () => {
    const s = await start({
      output: everything,
      run: ({ sql }: { sql: Sql }) => sql`SELECT bank_account FROM vendors`,
    });
    const { actor } = await s.agent(s.priya, ["vendors"]);
    const error = await s.kernel.endpoints.call(actor, "x", {}).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String(error.message)).not.toContain("TEST-4");
  });
});
