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
  expect(await seen({ amount: { lt: 1000 } })).toBe(true);
  expect(await seen({ amount: { lte: 98 } })).toBe(false);
  // The file itself says that it is in dollars, although its author could have used euros.
  expect(await seen({ currency: "USD" })).toBe(true);
  expect(await seen({ currency: "EUR" })).toBe(false);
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
  expect(within(usd, { currency: { not: "EUR" } })).toBe(true);
  expect(within([usd, eur], { currency: { not: "EUR" } })).toBe(false);
  const amount = (from: object, to: object) => within({ amount: from }, { amount: to });
  expect(amount({ lt: "100.00" }, { lt: 100 })).toBe(true);
  // By size, not as text.
  expect(amount({ gte: 1000 }, { gte: 200 })).toBe(true);
  expect(amount({ gte: 200 }, { gte: 1000 })).toBe(false);
  expect(amount({ lt: 200 }, { lt: 1000 })).toBe(true);
  expect(amount({ lt: 1000 }, { lt: 200 })).toBe(false);
  expect(amount({ gte: 5 }, { gt: 5 })).toBe(false);
  expect(amount({ gt: 5 }, { gte: 5 })).toBe(true);
  expect(amount({ lte: 5 }, { lt: 5 })).toBe(false);
  expect(amount({ lt: 5 }, { lte: 5 })).toBe(true);
  expect(amount({ lt: 5 }, { gte: 1 })).toBe(false);
  expect(amount({ in: [2, 3] }, { gt: 1, lt: 4 })).toBe(true);
  expect(amount({ in: [2, 4] }, { gt: 1, lt: 4 })).toBe(false);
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

describe("a file that waits, once its author may see less", () => {
  const columns = ["number", "amount"];
  const start = async () => {
    const s = await setup((def) => {
      const made = change(def);
      const edit = { fields: ["amount"], access: ["finance", "finance_lead"] };
      made.resources.invoices = { ...(made.resources.invoices as ResourceDef), edit };
      return made;
    });
    const all = (await s.kernel.records.list(s.lena, "invoices", { limit: 100 })).rows;
    const pick = (currency: string) => {
      const row = all.find((x) => x.values.currency === currency);
      return { id: row?.id as string, number: String(row?.values.number), version: row?.version };
    };
    return { s, usd: pick("USD"), eur: pick("EUR") };
  };
  const ask = async (s: Awaited<ReturnType<typeof start>>["s"], rows: ImportFile["rows"]) => {
    const file: ImportFile = { mode: "update", key: "number", columns, rows };
    const sent = await s.kernel.imports.run(s.priya, "invoices", { file, reason });
    if (sent.status !== "pending") throw new Error("It should wait");
    return sent.proposal;
  };

  test("isn't shown to people who can't find the records in it", async () => {
    const { s, usd, eur } = await start();
    const id = await ask(s, [
      { row: 2, values: [eur.number, "77.77"], version: eur.version ?? null },
    ]);
    const mixed = await ask(s, [
      { row: 2, values: [eur.number, "78"], version: eur.version ?? null },
      { row: 3, values: [usd.number, "78"], version: usd.version ?? null },
    ]);
    const fine = await ask(s, [
      { row: 2, values: [usd.number, "79"], version: usd.version ?? null },
    ]);
    const seen = async () => (await s.kernel.approvals.list(s.lena)).map((x) => x.id).toSorted();
    scopes.lena = { currency: "USD" };
    expect(await seen()).toEqual([fine]);
    // Her own view of it is no wider than that of the person she approves for.
    scopes.priya = { currency: "USD" };
    expect(await seen()).toEqual([fine]);
    for (const hidden of [id, mixed]) {
      await expect(s.kernel.approvals.importRows(s.lena, hidden, 0)).rejects.toThrow("Not found");
      await expect(s.kernel.approvals.decide(s.lena, hidden, true)).rejects.toThrow("Not found");
      expect(await s.kernel.approvals.visible(s.lena, [hidden])).toEqual(new Set());
    }
    expect((await s.kernel.approvals.importRows(s.lena, fine, 0)).total).toBe(1);

    // One that was deleted can't be found by anyone, so it goes by what its author saw.
    await s.company.write((tx) =>
      tx.query("DELETE FROM payments WHERE invoice_id = $1::text::bigint", [eur.id]),
    );
    await s.company.write((tx) =>
      tx.query("DELETE FROM invoices WHERE id = $1::text::bigint", [eur.id]),
    );
    expect(await seen()).toEqual([fine]);
    scopes.lena = {};
    expect(await seen()).toEqual([fine, id, mixed].toSorted());
    delete scopes.lena;
    delete scopes.priya;
  });

  test("shows new records by what its author could reach when they asked", async () => {
    const { s } = await start();
    const file = (values: string[]): ImportFile => ({
      ...{ mode: "create", key: null, rows: [{ row: 2, values, version: null }] },
      columns: ["number", "vendor_id", "amount", "currency", "due_date"],
    });
    const send = async (currency: string) => {
      const body = { file: file([`LT-${++n}`, "1", "5", currency, "2030-01-01"]), reason };
      const sent = await s.kernel.imports.run(s.priya, "invoices", body);
      return sent.status === "pending" ? sent.proposal : "";
    };
    const seen = async (id: string) =>
      (await s.kernel.approvals.list(s.lena)).some((x) => x.id === id);
    const [eur, usd] = [await send("EUR"), await send("USD")];
    scopes.priya = { currency: "USD" };
    scopes.lena = { currency: "USD" };
    expect([await seen(eur), await seen(usd)]).toEqual([false, true]);
    // Only the database knows the status. Their author could reach any, and she can't.
    scopes.lena = { status: "open" };
    expect([await seen(eur), await seen(usd)]).toEqual([false, false]);
    scopes.priya = { status: "open" };
    expect(await seen(usd)).toBe(false);
    // This one was asked for by someone who could only reach what she can.
    expect(await seen(await send("USD"))).toBe(true);
    delete scopes.lena;
    delete scopes.priya;
  });
});

test("people with the same moving scope always see each other's files", async () => {
  const before = (now: Date) => new Date(now.getTime() - 86_400_000).toISOString();
  let tick = 0;
  const moving: ResourceDef["scope"][] = [
    // With the moment that is the same for both.
    (_, now) => ({ created_at: { gte: before(now), lt: new Date(+now + 60_000).toISOString() } }),
    // With a clock of its own, which goes on in between.
    () => ({ created_at: { gte: before(new Date(Date.now() + tick++)) } }),
  ];
  for (const scope of moving) {
    const s = await setup((def) => ({
      ...def,
      resources: {
        ...def.resources,
        vendors: {
          ...(def.resources.vendors as ResourceDef),
          ...{ scope, import: { access: ["finance"], approval: { by: ["finance_lead"] } } },
        },
      },
    }));
    const file: ImportFile = {
      ...{ mode: "create", key: null, columns: ["name"] },
      rows: [{ row: 2, values: ["Newcomer"], version: null }],
    };
    const sent = await s.kernel.imports.run(s.priya, "vendors", { file, reason });
    if (sent.status !== "pending") throw new Error("It should wait");
    for (let i = 0; i < 5; i++) {
      expect(await s.kernel.approvals.list(s.lena)).toHaveLength(1);
    }
  }
});

test("a value that the column will round is nobody's to be sure of", async () => {
  // A limit right at the value that the request has, and one on the other side of rounding.
  for (const scope of [{ amount: { lt: 100 } }, { amount: { lte: 99.999 } }]) {
    scopes.lena = scope;
    const near = await ask(t.priya, { amount: "99.999" });
    expect(await sees(t.lena, near)).toBe(false);
    const kept = await ask(t.priya, { amount: "99.99" });
    expect(await sees(t.lena, kept)).toBe(true);
  }
  delete scopes.lena;
});
