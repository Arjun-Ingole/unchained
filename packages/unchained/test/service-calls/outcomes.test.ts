import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { AppDef } from "../../src/core/define.ts";
import { everyDatabase } from "../conformance/databases.ts";
import { createShop, REASON } from "./app.ts";
import { ACCESS_KEY, type Payments, paymentService } from "./payments.ts";
import { type Shop, shop } from "./shop.ts";

const UNKNOWN = { code: "unknown" };

/** One person, one server, and a payment provider that fails in every way it can. */
everyDatabase((target) => {
  let pay: Payments;
  let t: Shop;
  let next = 1;
  beforeAll(async () => {
    pay = await paymentService();
    await createShop(target.db);
    t = await shop(target.db, pay);
  }, 60_000);
  afterAll(async () => {
    pay.stop();
    await t.system.close();
  });
  beforeEach(() => {
    Object.assign(pay, { mood: "fine", arrived: async () => {} });
    pay.seen.length = 0;
  });
  const saved = async (id: number) =>
    (
      await target.db.read((tx) =>
        tx.query<{ call_key: string }>(`SELECT call_key FROM refunds WHERE order_id = ${id}`),
      )
    ).map((r) => r.call_key);

  test("done: the answer is saved, and the person is told", async () => {
    const id = ++next;
    const paid = pay.refunds.length;
    expect(await t.act(t.sam, id)).toEqual({
      status: "done",
      message: `Refund re_${paid + 1} is on its way`,
      link: { label: "Open the refund", url: `https://pay.example.com/re_${paid + 1}` },
    });
    const { values } = await t.get(id);
    expect(values).toMatchObject({ status: "refunded", refund: `re_${paid + 1}` });
    const story = await t.story(id);
    expect(story.map((e) => e.kind)).toEqual(["started", "succeeded"]);
    const [started, succeeded] = story;
    expect(succeeded).toMatchObject({
      ...{ operation: started?.operation, detail: `Refund re_${paid + 1} is on its way` },
      changes: { status: { from: "paid", to: "refunded" } },
    });
    // The key is the operation in the log, so both sides can be compared.
    expect(pay.refunds.at(-1)).toMatchObject({
      ...{ key: started?.operation, body: { payment: `pay_${id}`, cents: "4050", note: "sorry" } },
    });
    expect(await saved(id)).toEqual([started?.operation ?? ""]);
    expect(await t.waiting(id)).toBeUndefined();
  });

  test("failed: a refusal changes nothing, and it can be asked again", async () => {
    const id = ++next;
    pay.mood = "refuses";
    const paid = pay.refunds.length;
    const why = "The payment provider refused this (402): Card 4242 expired, asked with •••";
    await expect(t.act(t.sam, id)).rejects.toMatchObject({ code: "conflict", message: why });
    expect((await t.get(id)).values.status).toBe("paid");
    expect((await t.story(id)).at(-1)).toMatchObject({ kind: "failed", detail: why });
    pay.mood = "fine";
    await t.act(t.sam, id);
    expect(pay.refunds).toHaveLength(paid + 1);
    // A new try by a person is a new change, with a key of its own.
    expect(new Set(pay.seen.map((s) => s.key)).size).toBe(2);
  });

  for (const mood of ["drops", "slow", "breaks", "babbles"] as const) {
    test(`unknown when the service ${mood}: trying again does it once`, async () => {
      const id = ++next;
      pay.mood = mood;
      const paid = pay.refunds.length;
      await expect(t.act(t.sam, id)).rejects.toMatchObject(UNKNOWN);
      expect((await t.get(id)).values.status).toBe("paid");
      expect(await t.kinds(id)).toEqual(["started", "unknown"]);
      // Nobody can start another one, with a new key, while this is open.
      pay.mood = "fine";
      for (const who of [t.sam, t.mia]) {
        await expect(t.act(who, id)).rejects.toMatchObject({ code: "conflict" });
      }
      const open = await t.waiting(id);
      expect(open).toMatchObject({ status: "unknown", canRetry: true, canSettle: true });
      const reply = await t.kernel.unsettled.retry(t.sam, open?.id ?? "");
      expect(reply?.message).toBe(`Refund re_${paid + 1} is on its way`);
      expect(pay.refunds).toHaveLength(paid + 1);
      expect(new Set(pay.seen.map((s) => `${s.key} ${s.body}`)).size).toBe(1);
      expect((await t.get(id)).values).toMatchObject({ status: "refunded" });
      expect(await saved(id)).toHaveLength(1);
      expect(await t.kinds(id)).toEqual(["started", "unknown", "started", "succeeded"]);
      expect(new Set((await t.story(id)).map((e) => e.operation)).size).toBe(1);
      await expect(t.kernel.unsettled.retry(t.sam, open?.id ?? "")).rejects.toMatchObject({
        code: "not_found",
      });
    });
  }

  test("trying again sends the same, whatever changed since", async () => {
    const id = ++next;
    pay.mood = "deaf";
    await expect(t.act(t.sam, id)).rejects.toMatchObject(UNKNOWN);
    await target.db.write((tx) => tx.query(`UPDATE orders SET total = 1 WHERE id = ${id}`));
    pay.mood = "fine";
    await t.kernel.unsettled.retry(t.mia, (await t.waiting(id))?.id ?? "");
    expect(pay.seen).toHaveLength(2);
    expect(pay.seen[0]).toEqual(pay.seen[1] as (typeof pay.seen)[0]);
    // The log says who tried again. What is saved starts from the record as it is now.
    expect((await t.story(id)).at(-1)).toMatchObject({ actor: { id: t.mia.id } });
    expect((await t.get(id)).values.total).toMatch(/^1(\.00)?$/);
  });

  test("a refusal of a later try doesn't count as proof that the first one failed", async () => {
    const id = ++next;
    pay.mood = "drops";
    await expect(t.act(t.sam, id)).rejects.toMatchObject(UNKNOWN);
    pay.mood = "refuses";
    const open = (await t.waiting(id))?.id ?? "";
    await expect(t.kernel.unsettled.retry(t.sam, open)).rejects.toMatchObject(UNKNOWN);
    expect((await t.waiting(id))?.note).toStartWith("Trying again was refused:");
    await expect(t.act(t.sam, id)).rejects.toMatchObject({ code: "conflict" });
  });

  test("done there but not saved here: only saving is tried again", async () => {
    const id = ++next;
    const paid = pay.refunds.length;
    // Something else takes the row that `run` wants to add.
    pay.arrived = async () => {
      const key = pay.seen.at(-1)?.key;
      await target.db.write((tx) =>
        tx.query(`INSERT INTO refunds (call_key, order_id, amount) VALUES ('${key}', 0, 1)`),
      );
    };
    await expect(t.act(t.sam, id)).rejects.toMatchObject(UNKNOWN);
    expect((await t.get(id)).values.status).toBe("paid");
    const open = await t.waiting(id);
    expect(open).toMatchObject({ answered: true, canRetry: true });
    expect(open?.note).toStartWith("It was done, but the result couldn't be saved here.");
    const settle = { done: false, reason: REASON };
    await expect(t.kernel.unsettled.settle(t.sam, open?.id ?? "", settle)).rejects.toMatchObject({
      code: "conflict",
    });
    await target.db.write((tx) => tx.query("DELETE FROM refunds WHERE order_id = 0"));
    await t.kernel.unsettled.retry(t.sam, open?.id ?? "");
    expect(pay.seen).toHaveLength(1);
    expect(pay.refunds).toHaveLength(paid + 1);
    expect((await t.get(id)).values.status).toBe("refunded");
  });

  test("nothing is sent for a record that changed, isn't available or fails the check", async () => {
    const id = ++next;
    const { version } = await t.get(id);
    await target.db.write((tx) => tx.query(`UPDATE orders SET total = 2 WHERE id = ${id}`));
    const body = { input: { note: "" }, reason: REASON, version };
    const old = () => t.kernel.actions.run(t.sam, "orders", String(id), "refund", body);
    await expect(old()).rejects.toMatchObject({ code: "conflict" });
    await target.db.write((tx) =>
      tx.query(`INSERT INTO refunds (call_key, order_id, amount) VALUES ('older-${id}', ${id}, 1)`),
    );
    await expect(t.act(t.sam, id)).rejects.toThrow("There is a refund already.");
    expect(await t.kinds(id)).toEqual(["started", "failed"]);
    await target.db.write((tx) =>
      tx.query(`UPDATE orders SET status = 'refunded' WHERE id = ${id}`),
    );
    await expect(t.act(t.sam, id)).rejects.toMatchObject({ code: "conflict" });
    expect(pay.seen).toEqual([]);
    expect(await t.waiting(id)).toBeUndefined();
  });

  test("the record isn't locked during the call, and the result is saved on top", async () => {
    const id = ++next;
    pay.arrived = async () => {
      await target.other.write((tx) => tx.query(`UPDATE orders SET total = 77 WHERE id = ${id}`));
    };
    await t.act(t.sam, id);
    expect((await t.get(id)).values).toMatchObject({ status: "refunded" });
    expect(Number((await t.get(id)).values.total)).toBe(77);
  });
});

describe("what is kept out of sight", () => {
  const withApp = async (change?: (def: AppDef) => AppDef) => {
    const { pglite } = await import("../../src/db/pglite.ts");
    const { emptyDatabase } = await import("../empty-database.ts");
    const pay = await paymentService();
    const db = pglite(await emptyDatabase());
    await createShop(db);
    return { pay, t: await shop(db, pay, change ? { change } : {}) };
  };

  test("no key, answer or masked input in the log, the tables or the server's output", async () => {
    const printed = spyOn(console, "error").mockImplementation(() => {});
    const { pay, t } = await withApp((def) => {
      const orders = def.resources.orders;
      const refund = orders?.actions?.refund;
      if (!orders || !refund?.call) throw new Error("no refund");
      const { send } = refund.call;
      // As the clients of many services do: the error carries the whole request.
      refund.call.send = async (ctx) => {
        if (pay.mood === "fine") return send(ctx);
        const headers = { authorization: ACCESS_KEY };
        const e = new Error(`POST failed for ${ctx.record.card} with ${ACCESS_KEY}`);
        throw Object.assign(e, { config: { headers, data: ctx.input }, code: "ERR_BAD" });
      };
      return def;
    });
    try {
      pay.mood = "drops";
      await expect(t.act(t.sam, 1)).rejects.toMatchObject({
        message: "Something went wrong during the call. It may or may not have been done.",
      });
      const dump = async () =>
        JSON.stringify([
          await t.system.read((tx) => tx.query("SELECT * FROM unchained.calls")),
          await t.kernel.store.audit.list({ limit: 100 }),
          await t.kernel.unsettled.list(t.sam),
          printed.mock.calls,
        ]);
      const during = await dump();
      pay.mood = "fine";
      await t.act(t.sam, 2);
      const after = await dump();
      for (const secret of [ACCESS_KEY, "4242", "cs_private", "pin-1234"]) {
        expect(during).not.toContain(secret);
        expect(after).not.toContain(secret);
      }
      expect(printed.mock.calls.flat().join()).toContain("Error ERR_BAD");
      const card = (await t.story(2)).at(-1)?.changes?.card;
      expect(card).toEqual({ from: "••••••", to: "•••••• (changed)" });
    } finally {
      printed.mockRestore();
      pay.stop();
    }
  });

  test("a link that isn't a web address is left out", async () => {
    const { pay, t } = await withApp();
    expect(await t.act(t.sam, 1, "close")).toEqual({ status: "done", message: "Closed" });
    expect((await t.story(1)).at(-1)).toMatchObject({ detail: "Closed" });
    pay.stop();
  });

  test("a call that can't work stops the app from starting", async () => {
    const broken = (change: object) =>
      withApp((def) => {
        Object.assign(def.resources.orders?.actions?.refund?.call ?? {}, change);
        return def;
      });
    await expect(broken({ seconds: 61 })).rejects.toThrow("60 at most");
    await expect(broken({ retryHours: 0 })).rejects.toThrow("more than 0");
    await expect(
      withApp((def) => {
        const close = def.resources.orders?.actions?.close;
        if (close) delete close.run;
        return def;
      }),
    ).rejects.toThrow("neither run nor call");
  });
});
