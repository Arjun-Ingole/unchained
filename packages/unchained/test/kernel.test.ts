import { beforeAll, describe, expect, test } from "bun:test";
import type { ListQuery } from "../src/core/records.ts";
import { setup } from "./setup.ts";

const REASON = "Confirmed with the vendor by phone";
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
/** The first invoice matching a status and a minimum or maximum amount. */
async function invoice(status: string, test: (amount: number) => boolean = () => true) {
  const { rows } = await t.kernel.records.list(t.lena, "invoices", {
    filters: { status },
    limit: 100,
  });
  const row = rows.find((r) => test(Number(r.values.amount)));
  if (!row) throw new Error(`no ${status} invoice`);
  return row;
}

describe("reading", () => {
  test("masks sensitive columns in lists, and in records without the role", async () => {
    const { rows } = await t.kernel.records.list(t.priya, "vendors");
    expect(rows.every((r) => r.values.bank_account === "••••••")).toBe(true);
    expect((await t.kernel.records.get(t.sam, "vendors", "1")).values.bank_account).toBe("••••••");
    expect((await t.kernel.records.get(t.priya, "vendors", "1")).values.bank_account).toBe(
      "TEST-40210",
    );
    const before = await t.audit();
    expect(before[0]).toMatchObject({ kind: "read", detail: "Saw Bank account" });
    await t.kernel.records.history(t.priya, "vendors", "1");
    expect(await t.audit()).toHaveLength(before.length); // One view is one entry.
  });
  test("isn't logged when a sensitive value is missing, because nothing was seen", async () => {
    const empty = async (value: string) => {
      const [row] = await t.company.write((tx) =>
        tx.query<{ id: string }>(
          `INSERT INTO vendors (name, bank_account) VALUES ('Empty', ${value}) RETURNING id::text`,
        ),
      );
      return row?.id as string;
    };
    const before = (await t.audit()).length;
    for (const value of ["NULL", "''"]) {
      await t.kernel.records.get(t.priya, "vendors", await empty(value));
    }
    expect(await t.audit()).toHaveLength(before);
    // Whoever may not see it still can't tell an empty text from any other.
    const { values } = await t.kernel.records.get(t.sam, "vendors", await empty("''"));
    expect(values.bank_account).toBe("••••••");
    await t.company.write((tx) => tx.query("DELETE FROM vendors WHERE name = 'Empty'"));
  });

  test("refuses to filter or sort by sensitive or unknown columns", async () => {
    const queries: ListQuery[] = [
      { filters: { bank_account: "TEST-40210" } },
      { sort: "bank_account" },
      { sort: 'id"; DROP TABLE vendors; --' },
      { filters: { vendor_secret: "1" } },
    ];
    for (const q of queries) {
      await expect(t.kernel.records.list(t.priya, "vendors", q)).rejects.toMatchObject({
        code: "invalid",
      });
    }
  });

  test("treats hostile values as plain data", async () => {
    const q = { search: "'; DROP TABLE vendors; --" };
    expect((await t.kernel.records.list(t.sam, "vendors", q)).rows).toEqual([]);
    expect((await t.kernel.records.list(t.sam, "vendors", { search: "%" })).rows).toEqual([]);
    await expect(t.kernel.records.get(t.sam, "vendors", "1 OR 1=1")).rejects.toMatchObject({
      code: "invalid",
    });
    expect(await t.count("vendors")).toBe(12);
  });

  test("sorts numbers as numbers and pages through everything once", async () => {
    const seen: string[] = [];
    for (let offset = 0; ; offset += 50) {
      const page = await t.kernel.records.list(t.sam, "invoices", {
        sort: "amount",
        dir: "desc",
        offset,
      });
      seen.push(...page.rows.map((r) => String(r.values.amount)));
      if (!page.more) break;
    }
    expect(seen).toHaveLength(84);
    expect(seen).toEqual(seen.toSorted((a, b) => Number(b) - Number(a)));
  });

  test("gives the same answer for a hidden and a missing resource", async () => {
    const outsider = { ...t.sam, roles: ["intern"] };
    const hidden = await t.kernel.records.list(outsider, "vendors").catch((e) => e.message);
    const missing = await t.kernel.records.list(outsider, "nope").catch((e) => e.message);
    expect(hidden).toBe(missing);
  });

  test("the database itself refuses writes in a read", async () => {
    await expect(t.company.read((tx) => tx.query("UPDATE vendors SET name = 'x'"))).rejects.toThrow(
      /read-only/,
    );
  });
});

describe("changing", () => {
  test("saves the change with who, why, before and after", async () => {
    const v = await t.kernel.records.get(t.sam, "vendors", "2");
    const body = { input: { country: "SE" }, reason: REASON, version: v.version };
    expect(await t.kernel.actions.run(t.sam, "vendors", "2", "edit", body)).toEqual({
      status: "done",
    });
    expect((await t.kernel.records.get(t.sam, "vendors", "2")).values.country).toBe("SE");
    const [done, started] = await t.audit();
    expect(done).toMatchObject({
      kind: "succeeded",
      actor: { name: "Sam Okafor" },
      reason: REASON,
      changes: { country: { from: "NO", to: "SE" } },
    });
    expect(started).toMatchObject({ kind: "started", operation: done?.operation });
    // The version is now out of date, so replaying the same change is refused.
    await expect(t.kernel.actions.run(t.sam, "vendors", "2", "edit", body)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  test("needs a real reason, valid input and an allowed field", async () => {
    const { version } = await t.kernel.records.get(t.sam, "vendors", "3");
    const edit = (input: unknown, reason: string) =>
      t.kernel.actions.run(t.sam, "vendors", "3", "edit", { input, reason, version });
    await expect(edit({ country: "SE" }, "   x   ")).rejects.toMatchObject({ code: "invalid" });
    await expect(edit({}, REASON)).rejects.toMatchObject({ code: "invalid" });
    await expect(edit({ bank_account: "EVIL" }, REASON)).rejects.toMatchObject({ code: "invalid" });
    await expect(edit({ status: "inactive" }, REASON)).rejects.toMatchObject({ code: "invalid" });
  });

  test("refuses an action without the role, and records the attempt", async () => {
    const { version } = await t.kernel.records.get(t.sam, "vendors", "3");
    const run = t.kernel.actions.run(t.sam, "vendors", "3", "archive", { reason: REASON, version });
    await expect(run).rejects.toMatchObject({ code: "forbidden" });
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", action: "archive" });
  });

  test("inherited object names aren't actions", async () => {
    const run = t.kernel.actions.run(t.lena, "vendors", "3", "constructor", { reason: REASON });
    await expect(run).rejects.toMatchObject({ code: "not_found" });
  });

  test("archiving keeps the row", async () => {
    const { version } = await t.kernel.records.get(t.priya, "vendors", "4");
    await t.kernel.actions.run(t.priya, "vendors", "4", "archive", { reason: REASON, version });
    expect((await t.kernel.records.get(t.priya, "vendors", "4")).values.status).toBe("inactive");
    expect(await t.count("vendors")).toBe(12);
  });

  test("rolls everything back when a step fails", async () => {
    const inv = await invoice("open", (n) => n < 1000);
    // A payment already exists, so the action's second statement breaks a unique constraint.
    await t.company.write((tx) =>
      tx.query(
        "INSERT INTO payments (invoice_id, reference, recorded_by) VALUES ($1::text::bigint, 'x', 'x')",
        [inv.id],
      ),
    );
    const run = t.kernel.actions.run(t.priya, "invoices", inv.id, "mark_paid", {
      input: { reference: "BANK-1" },
      reason: REASON,
      version: inv.version,
    });
    await expect(run).rejects.toMatchObject({ code: "conflict" });
    expect((await t.kernel.records.get(t.priya, "invoices", inv.id)).values.status).toBe("open");
    expect((await t.audit())[0]).toMatchObject({ kind: "failed", action: "mark_paid" });
  });
});

describe("approvals", () => {
  let payments = 0;
  const pay = async () => {
    const inv = await invoice("open", (n) => n > 1000);
    const res = await t.kernel.actions.run(t.priya, "invoices", inv.id, "mark_paid", {
      input: { reference: `BANK-22-${++payments}` },
      reason: REASON,
      version: inv.version,
    });
    if (res.status !== "pending") throw new Error("expected a request");
    return { inv, id: res.proposal };
  };

  test("a large payment waits for someone else, then runs exactly once", async () => {
    const before = (await t.count("payments")) ?? 0;
    const { inv, id } = await pay();
    expect((await t.kernel.records.get(t.priya, "invoices", inv.id)).values.status).toBe("open");
    await expect(t.kernel.approvals.decide(t.priya, id, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(t.kernel.approvals.decide(t.sam, id, true)).rejects.toMatchObject({
      code: "forbidden",
    });

    const results = await Promise.allSettled([
      t.kernel.approvals.decide(t.lena, id, true),
      t.kernel.approvals.decide(t.lena, id, true),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await t.kernel.records.get(t.priya, "invoices", inv.id)).values.status).toBe("paid");
    expect(await t.count("payments")).toBe(before + 1);
    const done = (await t.audit()).find((e) => e.kind === "succeeded");
    expect(done).toMatchObject({ actor: { name: "Priya Nair" }, approvedBy: "Lena Fischer" });
  });

  test("an approver can't approve their own request", async () => {
    const inv = await invoice("open", (n) => n > 1000);
    const res = await t.kernel.actions.run(t.lena, "invoices", inv.id, "mark_paid", {
      input: { reference: "BANK-33" },
      reason: REASON,
      version: inv.version,
    });
    const id = res.status === "pending" ? res.proposal : "";
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  test("stops if the record changed after the request", async () => {
    const { inv, id } = await pay();
    await t.company.write((tx) =>
      tx.query("UPDATE invoices SET amount = amount + 5000 WHERE id = $1::text::bigint", [inv.id]),
    );
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await t.kernel.records.get(t.priya, "invoices", inv.id)).values.status).toBe("open");
  });

  test("stops if the requester lost access after the request", async () => {
    const { id } = await pay();
    await t.kernel.store.people.setActive("priya@acme.test", false);
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toMatchObject({
      code: "conflict",
    });
    await t.kernel.store.people.setActive("priya@acme.test", true);
  });

  test("a rejection needs a reason and is final", async () => {
    const { id } = await pay();
    await expect(t.kernel.approvals.decide(t.lena, id, false, "no")).rejects.toMatchObject({
      code: "invalid",
    });
    await t.kernel.approvals.decide(t.lena, id, false, "This was already paid last week");
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toMatchObject({
      code: "conflict",
    });
  });
});

describe("agents", () => {
  test("never see sensitive values, even when the owner can", async () => {
    const { actor } = await t.agent(t.priya);
    expect((await t.kernel.records.get(actor, "vendors", "1")).values.bank_account).toBe("••••••");
    expect((await t.audit())[0]).toMatchObject({ kind: "read", actor: { kind: "agent" } });
  });

  test("can only propose, and only what the definition allows", async () => {
    const { actor } = await t.agent(t.priya);
    const v = await t.kernel.records.get(actor, "vendors", "5");
    const body = { input: { country: "FR" }, reason: REASON, version: v.version };
    expect(await t.kernel.actions.run(actor, "vendors", "5", "edit", body)).toMatchObject({
      status: "pending",
    });
    expect((await t.kernel.records.get(actor, "vendors", "5")).values.country).toBe("JP");
    await expect(
      t.kernel.actions.run(actor, "vendors", "5", "archive", {
        reason: REASON,
        version: v.version,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  test("stay inside the resources they were given, and the owner's own access", async () => {
    const { actor } = await t.agent(t.sam, ["invoices"]);
    await expect(t.kernel.records.list(actor, "vendors")).rejects.toMatchObject({
      code: "not_found",
    });
    const readOnly = (await t.agent(t.sam, ["vendors"], false)).actor;
    const v = await t.kernel.records.get(readOnly, "vendors", "6");
    await expect(
      t.kernel.actions.run(readOnly, "vendors", "6", "edit", {
        input: { country: "FR" },
        reason: REASON,
        version: v.version,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const outsider = { ...t.sam, roles: ["intern"] };
    await expect(t.agent(outsider, ["vendors"])).rejects.toMatchObject({ code: "not_found" });
  });

  test("lose access when revoked, including for requests already made", async () => {
    const { actor, token, id } = await t.agent(t.sam);
    const v = await t.kernel.records.get(actor, "vendors", "7");
    const res = await t.kernel.actions.run(actor, "vendors", "7", "edit", {
      input: { country: "FR" },
      reason: REASON,
      version: v.version,
    });
    expect(await t.kernel.store.agents.revoke(t.priya, id)).toBe(false);
    expect(await t.kernel.store.agents.revoke(t.sam, id)).toBe(true);
    expect(await t.kernel.store.agents.byToken(token)).toBeNull();
    const proposal = res.status === "pending" ? res.proposal : "";
    await expect(t.kernel.approvals.decide(t.sam, proposal, true)).rejects.toMatchObject({
      code: "conflict",
    });
  });
});
