import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { z } from "zod";
import { pglite } from "../../src/db/pglite.ts";
import { action, type Human, Kernel, resource, type Scope, service } from "../../src/index.ts";
import { add, everyDatabase } from "../conformance/databases.ts";
import { emptyDatabase } from "../empty-database.ts";
import { SECRET } from "../setup.ts";
import { ACCESS_KEY, type Payments, paymentService } from "./payments.ts";

const REASON = "The customer asked for it";

/** An action that picks a record, calls a service, and adds a record with the answer. */
everyDatabase((target) => {
  let pay: Payments;
  let kernel: Kernel;
  let mia: Human;
  let failing = false;
  /** Which accounts people see. It can change while an action runs. */
  let accounts: Scope = {};

  beforeAll(async () => {
    pay = await paymentService();
    await target.db.write(async (tx) => {
      const key = "id integer PRIMARY KEY";
      await tx.query(`CREATE TABLE bills (${key}, code varchar(20), total integer, paid integer)`);
      await tx.query(`CREATE TABLE accounts (${key}, name varchar(20), open integer)`);
      await tx.query(`CREATE TABLE refunds (${key}, bill integer, sent_to integer,
        number varchar(40) NOT NULL UNIQUE)`);
    });
    const bill = (id: number) => ({ id, code: `B${id}`, total: 50, paid: 1 });
    await add(target.db, "bills", [1, 2, 3, 4, 5].map(bill));
    await add(target.db, "accounts", [
      { id: 1, name: "Main", open: 1 },
      { id: 2, name: "Closed", open: 0 },
    ]);
    const call = service({
      ...{ name: "Payments", url: pay.url, headers: { Authorization: `Bearer ${ACCESS_KEY}` } },
    });
    const refund = action({
      ...{ label: "Refund", description: "Sends the money back.", access: ["manager"] },
      input: z.object({ account: z.string(), amount: z.number() }),
      links: { account: "accounts" },
      start: (b) => ({ amount: b.total }),
      available: (b) => b.paid === 1,
      call: {
        ...{ seconds: 20, retryHours: 24 },
        send: ({ input, key, signal }) =>
          call("POST", "refunds", {
            body: input,
            answer: z.object({ id: z.string() }),
            key,
            signal,
          }),
      },
      run: async ({ record, input, result, insert, update }) => {
        await insert("refunds", {
          ...{ id: record.id, bill: record.id, sent_to: input.account, number: result.id },
        });
        if (failing) throw new Error("the disk is full");
        await update({ paid: 0 });
      },
    });
    const all = { read: ["manager"] };
    const columns = ["code", "total", "paid"];
    kernel = await Kernel.create(
      {
        name: "Shop",
        databases: { main: target.db },
        resources: {
          bills: resource({
            ...{ ...all, label: "Bills", table: "bills", title: "code", columns },
            actions: { refund },
          }),
          // The same rows under another name.
          again: resource({
            ...{ ...all, label: "Again", table: "bills", title: "code", columns },
            actions: { refund },
          }),
          accounts: resource({
            ...{ ...all, label: "Accounts", table: "accounts", title: "name", columns: ["name"] },
            scope: () => accounts,
          }),
          refunds: resource({
            ...{ ...all, label: "Refunds", table: "refunds", title: ["bill", "number"] },
            ...{ columns: ["bill", "sent_to", "number"], links: { bill: "bills" } },
          }),
        },
        auditors: ["manager"],
      },
      { system: pglite(await emptyDatabase()), secret: SECRET },
    );
    await kernel.store.people.upsert({ email: "mia@shop.test", name: "Mia", roles: ["manager"] });
    mia = (await kernel.store.people.byEmail("mia@shop.test")) as Human;
  }, 60_000);
  afterAll(() => pay?.stop());
  beforeEach(() => {
    failing = false;
    accounts = {};
    Object.assign(pay, { mood: "fine", arrived: async () => {} });
    pay.seen.length = 0;
  });

  const refund = async (id: string, account: string, name = "bills") => {
    const { version, actions } = await kernel.records.get(mia, name, id);
    const input = { ...actions.find((a) => a.key === "refund")?.start, account };
    return kernel.actions.run(mia, name, id, "refund", { version, input, reason: REASON });
  };
  const refundsOf = async (bill: string) =>
    (await kernel.records.list(mia, "refunds", { filters: { bill } })).rows;

  test("starts from the record, calls once and logs what it added", async () => {
    await refund("1", "1");
    expect(pay.seen.map((x) => JSON.parse(x.body))).toEqual([{ amount: 50, account: "1" }]);
    const [made] = await refundsOf("1");
    expect(made?.title).toMatch(/^B1 · re_\d+$/);
    const [entry] = await kernel.records.history(mia, "bills", "1");
    expect(entry).toMatchObject({
      ...{ kind: "succeeded", added: [{ resource: "refunds", record: "1" }] },
    });
  });

  test("sends nothing for a record they can't see, and lets go of the row", async () => {
    accounts = { open: 1 };
    await expect(refund("2", "2")).rejects.toThrow("not found, or you don't have access");
    expect(pay.seen).toEqual([]);
    expect(await refundsOf("2")).toEqual([]);
    // Nothing is left that holds the bill, under either name.
    expect((await refund("2", "1", "again")).status).toBe("done");
  });

  test("adds nothing when saving fails, and adds it once when it is tried again", async () => {
    failing = true;
    await expect(refund("3", "1")).rejects.toMatchObject({ code: "unknown" });
    expect(await refundsOf("3")).toEqual([]);
    await expect(refund("3", "1", "again")).rejects.toMatchObject({ code: "conflict" });
    failing = false;
    const [open] = await kernel.unsettled.list(mia);
    expect(open).toMatchObject({ title: "B3", answered: true, canRetry: true });
    await kernel.unsettled.retry(mia, open?.id as string);
    expect(pay.seen).toHaveLength(1);
    expect(await refundsOf("3")).toHaveLength(1);
    const entries = await kernel.records.history(mia, "refunds", "3");
    expect(entries.filter((e) => e.action === "create")).toHaveLength(1);
  });

  test("an answer that got lost is asked for again with the same key", async () => {
    pay.mood = "drops";
    await expect(refund("4", "1")).rejects.toMatchObject({ code: "unknown" });
    pay.mood = "fine";
    const [open] = await kernel.unsettled.list(mia);
    await kernel.unsettled.retry(mia, open?.id as string);
    expect(new Set(pay.seen.map((x) => x.key)).size).toBe(1);
    expect(await refundsOf("4")).toHaveLength(1);
  });
});
