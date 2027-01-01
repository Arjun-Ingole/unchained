import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { ImportFile } from "../src/core/import-file.ts";
import { isWithin, limitsOf } from "../src/core/scope.ts";
import type { Actor, AppDef, Human, ResourceDef, Scope } from "../src/index.ts";
import { setup } from "./setup.ts";

setDefaultTimeout(30_000);
const reason = "Agreed with the vendor";
/** What each person is limited to, by the first part of their address. */
const scopes: Record<string, Scope> = {};
const change = (def: AppDef): AppDef => {
  const { invoices, vendors } = def.resources as Record<string, ResourceDef>;
  const approval = { by: ["finance_lead"] };
  return {
    ...def,
    resources: {
      vendors: vendors as ResourceDef,
      invoices: {
        ...(invoices as ResourceDef),
        scope: (h) => {
          const scope = scopes[h.email.split("@")[0] as string];
          return scope === undefined ? {} : scope;
        },
        create: { ...(invoices?.create as NonNullable<ResourceDef["create"]>), approval },
        edit: { fields: ["amount"], access: ["finance", "finance_lead"], agents: "propose" },
        import: { access: ["finance"], approval },
      },
    },
  };
};
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup(change);
});
let n = 0;
const invoice = (input: object) => ({
  ...{ number: `SC-${++n}`, vendor_id: "1", amount: "50", currency: "USD", due_date: "2030-01-01" },
  ...input,
});
const ask = async (who: Actor, input: object) => {
  const made = await t.kernel.actions.create(who, "invoices", { input: invoice(input), reason });
  if (made.status !== "pending") throw new Error("It should wait");
  return made.proposal;
};
const sees = async (h: Human, id: string) =>
  (await t.kernel.approvals.list(h)).some((r) => r.id === id);

describe("a request for a new record", () => {
  test("is only seen by approvers whose scope certainly includes it", async () => {
    scopes.lena = { amount: { lt: 100 } };
    const [small, large] = [await ask(t.priya, {}), await ask(t.priya, { amount: "100" })];
    expect([await sees(t.lena, small), await sees(t.lena, large)]).toEqual([true, false]);
    await expect(t.kernel.approvals.decide(t.lena, large, true)).rejects.toThrow();

    scopes.lena = [{ currency: { in: ["EUR", "GBP"] } }, { amount: { gte: 100 } }];
    expect([await sees(t.lena, small), await sees(t.lena, large)]).toEqual([false, true]);
    // Nobody can know its status before it is saved.
    scopes.lena = { status: "open" };
    expect([await sees(t.lena, small), await sees(t.lena, large)]).toEqual([false, false]);
    scopes.lena = {};
    await t.kernel.approvals.decide(t.lena, small, true);
  });

  test("outside the requester's own scope isn't taken, for agents too", async () => {
    scopes.priya = [{ amount: { lt: 100 } }, { currency: "EUR" }];
    const { actor } = await t.agent(t.priya);
    for (const who of [t.priya, actor]) {
      await expect(ask(who, { amount: "100" })).rejects.toThrow("outside your own access");
      await ask(who, { amount: "99.99" });
      await ask(who, { amount: "100", currency: "EUR" });
    }
    delete scopes.priya;
  });

  test("is checked against the requester's scope again when it is approved", async () => {
    scopes.priya = { amount: { lt: 100 } };
    const id = await ask(t.priya, { amount: "60" });
    scopes.priya = { amount: { lt: 50 } };
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toThrow("outside your own");
    delete scopes.priya;
  });
});

test("an agent can't ask to move a record out of its owner's scope", async () => {
  scopes.priya = { status: { in: ["open", "on_hold"] }, amount: { lt: 5000 } };
  const { actor } = await t.agent(t.priya);
  const [row] = (await t.kernel.records.list(actor, "invoices")).rows;
  const edit = (amount: string) =>
    t.kernel.actions.run(actor, "invoices", row?.id as string, "edit", {
      ...{ version: row?.version, input: { amount }, reason },
    });
  await expect(edit("5000")).rejects.toThrow("outside your own access");
  expect((await edit("4999.99")).status).toBe("pending");
  delete scopes.priya;
});

test("a file is only shown to an approver who sees at least as much as its author", async () => {
  scopes.priya = { currency: { in: ["EUR", "USD"] }, amount: { lt: 100 } };
  const columns = ["number", "vendor_id", "amount", "currency", "due_date"];
  const file = (amount: string): ImportFile => ({
    ...{ mode: "create", key: null, columns },
    rows: [{ row: 2, values: [`SF-${++n}`, "1", amount, "USD", "2030-01-01"], version: null }],
  });
  const problems = (await t.kernel.imports.check(t.priya, "invoices", file("100"))).rows[0]
    ?.problems;
  expect(problems?.[0]?.message).toContain("outside your own access");
  const sent = await t.kernel.imports.run(t.priya, "invoices", { file: file("99"), reason });
  if (sent.status !== "pending") throw new Error("It should wait");
  const seen = async (scope: Scope) => {
    scopes.lena = scope;
    return sees(t.lena, sent.proposal);
  };
  expect(await seen({})).toBe(true);
  expect(await seen({ amount: { lt: 100 } })).toBe(true);
  expect(await seen([{ status: "paid" }, { currency: { in: ["USD", "GBP", "EUR"] } }])).toBe(true);
  // Wider or not, it isn't the same condition, so nobody can be sure.
  expect(await seen({ amount: { lt: 1000 } })).toBe(false);
  expect(await seen({ currency: "USD" })).toBe(false);
  expect(await seen({ amount: { lt: 100 }, status: "open" })).toBe(false);
  expect(await seen(null)).toBe(false);
  delete scopes.lena;
  delete scopes.priya;
});

test("one scope is only inside another if every way into it is", () => {
  const r = t.kernel.app.resources.get("invoices");
  if (!r) throw new Error("no invoices");
  const limits = (scope: Scope) => {
    scopes.sam = scope;
    return limitsOf(r, t.sam);
  };
  const within = (inner: Scope, outer: Scope) => isWithin(limits(inner), limits(outer));
  const [eur, usd]: [Scope, Scope] = [{ currency: "EUR" }, { currency: "USD" }];
  expect(within(eur, {})).toBe(true);
  expect(within({}, eur)).toBe(false);
  expect(within(eur, [usd, eur])).toBe(true);
  expect(within([usd, eur], eur)).toBe(false);
  expect(within({ currency: { not: "EUR" } }, usd)).toBe(false);
  expect(within(usd, { currency: { not: "EUR" } })).toBe(false);
  expect(within(null, {})).toBe(false);
  expect(within({}, null)).toBe(false);
  delete scopes.sam;
});

test("to Postgres NaN is larger than any number, but it isn't inside a scope of large ones", async () => {
  await t.company.write(async (tx) => {
    await tx.query("ALTER TABLE invoices ALTER COLUMN amount TYPE numeric");
    await tx.query(`INSERT INTO invoices (number, vendor_id, amount, currency, due_date)
                    VALUES ('NAN-1', 1, 'NaN', 'USD', '2030-01-01')`);
  });
  const found = async (scope: Scope) => {
    scopes.sam = scope;
    return (await t.kernel.records.count(t.sam, "invoices", { search: "NAN-1" })).count;
  };
  expect(await found({})).toBe(1);
  expect(await found({ amount: { gte: 0 } })).toBe(0);
  expect(await found({ amount: { gt: 0 } })).toBe(0);
  expect(await found({ amount: { lt: 10 } })).toBe(0);
  delete scopes.sam;
});

test("a mistake in a scope takes away that list, not the app", async () => {
  const { manifest } = await import("../src/core/manifest.ts");
  scopes.priya = { nope: "x" };
  expect(manifest(t.kernel, t.priya).map((r) => r.name)).toContain("invoices");
  await expect(t.kernel.records.list(t.priya, "invoices")).rejects.toThrow(`unknown column "nope"`);
  delete scopes.priya;
});
