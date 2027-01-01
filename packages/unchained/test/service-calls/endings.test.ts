import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Agent, AppDef, Human } from "../../src/core/define.ts";
import { pglite } from "../../src/db/pglite.ts";
import { createHandler } from "../../src/server/index.ts";
import { browser } from "../browser.ts";
import { emptyDatabase } from "../empty-database.ts";
import { ORIGIN } from "../setup.ts";
import { createShop, REASON } from "./app.ts";
import { type Payments, paymentService } from "./payments.ts";
import { type Shop, shop } from "./shop.ts";

setDefaultTimeout(30_000);
const UNKNOWN = { code: "unknown" };

let pay: Payments;
let t: Shop;
const open = async (change?: (def: AppDef) => AppDef) => {
  const db = pglite(await emptyDatabase());
  await createShop(db);
  t = await shop(db, pay, change ? { change } : {});
};
beforeEach(async () => {
  pay = await paymentService();
  await open();
});
afterEach(() => pay.stop());

const LARGE = 55;
const pending = (r: { status: string; proposal?: string }) => {
  if (r.status !== "pending" || !r.proposal) throw new Error("expected a request");
  return r.proposal;
};
const request = async (id: string) => (await t.kernel.store.proposals.list({ id }))[0];
const idOf = async (record: number | string, who: Human = t.mia) =>
  (await t.waiting(record, who))?.id ?? "";

describe("settling by hand", () => {
  test("a service that ignores keys is never called again", async () => {
    pay.mood = "drops";
    await expect(t.act(t.sam, 1, "send_receipt")).rejects.toMatchObject(UNKNOWN);
    expect(await t.waiting(1)).toMatchObject({ canRetry: false, canSettle: true });
    const id = await idOf(1);
    await expect(t.kernel.unsettled.retry(t.sam, id)).rejects.toMatchObject({ code: "conflict" });
    expect(pay.seen).toHaveLength(1);
    const settle = (done: boolean, reason: unknown = REASON) =>
      t.kernel.unsettled.settle(t.sam, id, { done, reason });
    await expect(settle(false, "")).rejects.toMatchObject({ code: "invalid" });
    await settle(false);
    await expect(settle(true)).rejects.toMatchObject({ code: "not_found" });
    expect((await t.story(1)).at(-1)).toMatchObject({
      ...{ kind: "failed", detail: "support checked: it was not done", reason: REASON },
    });
    pay.mood = "fine";
    expect(await t.act(t.sam, 1, "send_receipt")).toEqual({ status: "done" });
  });

  test("the key is only used for as long as the service remembers it", async () => {
    pay.mood = "drops";
    await expect(t.act(t.sam, 1)).rejects.toMatchObject(UNKNOWN);
    const id = await idOf(1);
    await t.system.write((tx) =>
      tx.query("UPDATE unchained.calls SET sent_at = now() - interval '25 hours'"),
    );
    expect(await t.waiting(1)).toMatchObject({ canRetry: false });
    await expect(t.kernel.unsettled.retry(t.sam, id)).rejects.toMatchObject({ code: "conflict" });
    expect(pay.seen).toHaveLength(1);
  });

  test("only for who could do it themselves, and only while they still can", async () => {
    await open((def) => {
      const orders = def.resources.orders;
      const refund = orders?.actions?.refund;
      if (orders && refund) {
        orders.read = [...orders.read, "auditor", "viewer"];
        refund.mfa = true;
      }
      return def;
    });
    const viewer = await t.as("viewer");
    const sam = { ...t.sam, mfa: true };
    pay.mood = "drops";
    await expect(t.act(sam, 1)).rejects.toMatchObject(UNKNOWN);
    await expect(t.act({ ...t.mia, mfa: true }, LARGE - 1)).resolves.toMatchObject({
      status: "pending",
    });
    const id = await idOf(1);
    const tries = (who: Human) => [
      () => t.kernel.unsettled.retry(who, id),
      () => t.kernel.unsettled.settle(who, id, { done: false, reason: REASON }),
    ];
    for (const go of tries(viewer)) await expect(go()).rejects.toMatchObject({ code: "not_found" });
    for (const go of tries(t.sam)) {
      await expect(go()).rejects.toMatchObject({ code: "mfa_required" });
    }
    await t.system.write((tx) =>
      tx.query("UPDATE unchained.users SET active = false WHERE id = $1", [sam.id]),
    );
    for (const go of tries(sam)) await expect(go()).rejects.toMatchObject({ code: "forbidden" });
    expect(pay.seen).toHaveLength(1);
    expect(await t.waiting(1, viewer)).toBeUndefined();
  });

  test("not for records outside someone's own rows", async () => {
    pay.mood = "drops";
    const south = 51;
    const res = await t.act(t.mia, south, "send_receipt").catch((e) => e);
    expect(res).toMatchObject(UNKNOWN);
    expect(await t.waiting(south, t.sam)).toBeUndefined();
    await expect(
      t.kernel.unsettled.settle(t.sam, await idOf(south), { done: true, reason: REASON }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a call that nobody can look into any more", () => {
  const left = async (take: () => Promise<unknown>) => {
    await open((def) => ({ ...def, admins: ["admin"] }));
    pay.mood = "drops";
    await expect(t.act(t.sam, 1)).rejects.toMatchObject(UNKNOWN);
    await take();
  };
  const remove = () =>
    left(() => t.company.write((tx) => tx.query("DELETE FROM orders WHERE id = 1")));

  test("is shown to auditors and admins, with only what finds it, and can be settled", async () => {
    await remove();
    const admin = await t.as("admin");
    for (const who of [t.sam, t.mia]) expect(await t.waiting(1, who)).toBeUndefined();
    for (const who of [t.aud, admin]) {
      const call = await t.waiting(1, who);
      expect(call).toMatchObject({
        ...{ bare: true, record: "1", action: "refund", actionLabel: "Refund" },
        ...{ resourceLabel: "Orders", canSettle: true, canRetry: false },
      });
      expect(call?.sentAt).toBeTruthy();
      // Not who did it, why, with what, or what the service said.
      const hidden = { actor: null, reason: null, note: null, request: null, input: {} };
      expect(call).toMatchObject(hidden);
      expect(JSON.stringify(call)).not.toMatch(/sorry|support|parcel/);
    }
    const id = await idOf(1, admin);
    const settle = (who: Human, reason = REASON) =>
      t.kernel.unsettled.settle(who, id, { done: true, reason });
    await expect(settle(t.mia)).rejects.toMatchObject({ code: "not_found" });
    await expect(settle(admin, "")).rejects.toMatchObject({ code: "invalid" });
    await expect(t.kernel.unsettled.retry(admin, id)).rejects.toMatchObject({ code: "conflict" });
    await settle(admin);
    expect(await t.waiting(1, t.aud)).toBeUndefined();
    expect((await t.story(1)).at(-1)).toMatchObject({
      ...{ kind: "succeeded", actor: { id: admin.id }, detail: "admin checked: it was done" },
    });
  });

  test("also when its action or resource was removed, or its key no longer fits", async () => {
    await left(async () => {});
    for (const change of [
      (def: AppDef) => {
        delete def.resources.orders?.actions?.refund;
      },
      (def: AppDef) => {
        def.resources = { renamed: def.resources.orders as (typeof def.resources)[string] };
        def.endpoints = {};
      },
      (def: AppDef) => {
        if (def.resources.orders) def.resources.orders.primaryKey = ["id", "number"];
      },
    ]) {
      const later = await shop(t.company, pay, {
        system: t.system,
        change: (def) => {
          change(def);
          return def;
        },
      });
      expect(await later.waiting(1, later.mia)).toBeUndefined();
      expect(await later.waiting(1, later.aud)).toMatchObject({ bare: true, canSettle: true });
    }
  });
});

describe("seeing a call gives no right to settle it", () => {
  const lost = async (read: string[] = []) => {
    await open((def) => {
      const { orders } = def.resources;
      if (orders) orders.read = [...orders.read, ...read];
      return { ...def, admins: ["admin"] };
    });
    pay.mood = "drops";
    await expect(t.act(t.sam, 1)).rejects.toMatchObject(UNKNOWN);
  };
  const settle = async (who: Human, done = false) =>
    t.kernel.unsettled.settle(who, await idOf(1, t.aud), { done, reason: REASON });
  const leave = async (...people: Human[]) => {
    for (const h of people) {
      await t.kernel.store.transaction((tx) => t.kernel.store.people.activate(tx, h.id, false));
    }
  };

  test("while someone who may run it can, whether or not an auditor sees the record", async () => {
    for (const read of [[], ["auditor", "admin"]]) {
      await lost(read);
      const admin = await t.as("admin");
      for (const who of [t.aud, admin]) {
        expect(await t.waiting(1, who)).toMatchObject({ canSettle: false, canRetry: false });
        for (const done of [true, false]) {
          await expect(settle(who, done)).rejects.toMatchObject({ code: "forbidden" });
        }
        const retry = t.kernel.unsettled.retry(who, await idOf(1, who));
        await expect(retry).rejects.toMatchObject({ code: "forbidden" });
      }
      expect(pay.seen).toHaveLength(1);
      expect(await t.kinds(1)).toEqual(["started", "unknown"]);
      pay.seen.length = 0;
      await settle(t.sam);
    }
  });

  test("until nobody active has the role, and then only to say how it ended", async () => {
    for (const read of [[], ["auditor"]]) {
      await lost(read);
      await leave(t.sam);
      // A manager may run it too.
      await expect(settle(t.aud)).rejects.toMatchObject({ code: "forbidden" });
      await leave(t.mia);
      expect(await t.waiting(1, t.aud)).toMatchObject({ canSettle: true, canRetry: false });
      const retry = t.kernel.unsettled.retry(t.aud, await idOf(1, t.aud));
      await expect(retry).rejects.toMatchObject({ code: read.length ? "forbidden" : "conflict" });
      // Someone gets the role back, so it is up to them again.
      const ben = await t.as("support", "ben@shop.test");
      await expect(settle(t.aud)).rejects.toMatchObject({ code: "forbidden" });
      await leave(ben);
      await settle(t.aud);
      expect(await t.waiting(1, t.aud)).toBeUndefined();
    }
  });

  test("until its record is outside the rows of everyone who may run it", async () => {
    await lost();
    await t.company.write((tx) => tx.query("UPDATE orders SET region = 'south' WHERE id = 1"));
    expect(await t.waiting(1, t.sam)).toBeUndefined();
    // Managers see every region.
    await expect(settle(t.aud)).rejects.toMatchObject({ code: "forbidden" });
    await leave(t.mia);
    await settle(t.aud, true);
    expect((await t.story(1)).at(-1)).toMatchObject({ kind: "succeeded" });
  });

  test("also for a custom page's endpoint", async () => {
    await open((def) => ({ ...def, admins: ["admin"] }));
    pay.mood = "drops";
    const input = { email: "jo@example.test", cents: 500 };
    const call = t.kernel.endpoints.call(t.sam, "send_voucher", { input, reason: REASON });
    await expect(call).rejects.toMatchObject(UNKNOWN);
    const end = async () =>
      t.kernel.unsettled.settle(t.aud, await idOf("send_voucher", t.aud), {
        ...{ done: false, reason: REASON },
      });
    await expect(end()).rejects.toMatchObject({ code: "forbidden" });
    await leave(t.sam, t.mia);
    await end();
  });
});

describe("a server that was paused just before sending", () => {
  /** Another server gives up on the call and someone says it wasn't done, all during the pause. */
  const takeOver = async () => {
    await t.system.write((tx) =>
      tx.query("UPDATE unchained.calls SET started_at = now() - interval '6 minutes'"),
    );
    await t.kernel.tidy();
    await t.kernel.unsettled.settle(t.mia, await idOf(1), { done: false, reason: REASON });
  };

  test("sends nothing once the call was settled", async () => {
    const { calls } = t.kernel.store;
    const sending = calls.sending.bind(calls);
    calls.sending = async (...args) => {
      const ok = await sending(...args);
      await takeOver();
      return ok;
    };
    await expect(t.act(t.sam, 1)).rejects.toThrow("nothing was sent");
    expect(pay.seen).toEqual([]);
  });

  test("asks again if the last answer is old", async () => {
    const { calls } = t.kernel.store;
    const current = calls.current.bind(calls);
    const now = Date.now;
    calls.current = async (...args) => {
      const ok = await current(...args);
      calls.current = current;
      await takeOver();
      Date.now = () => now() + 31_000;
      return ok;
    };
    const run = t.act(t.sam, 1).finally(() => {
      Date.now = now;
    });
    await expect(run).rejects.toThrow("nothing was sent");
    expect(pay.seen).toEqual([]);
  });
});

describe("a server that stops halfway", () => {
  /** Leaves a call as it is in the middle of a step, and lets time pass. */
  const stopAt = async (set: string) => {
    pay.mood = "drops";
    await expect(t.act(t.sam, 1)).rejects.toMatchObject(UNKNOWN);
    const old = "status = 'running', note = NULL, started_at = now() - interval '6 minutes'";
    await t.system.write((tx) => tx.query(`UPDATE unchained.calls SET ${old} ${set}`));
    pay.mood = "fine";
  };

  test("before anything was sent: it failed, and can be asked again", async () => {
    await stopAt(", sent = NULL, sent_at = NULL");
    await t.kernel.tidy();
    expect((await t.story(1)).at(-1)).toMatchObject({
      ...{ kind: "failed", detail: "The server stopped before anything was sent." },
    });
    expect(await t.waiting(1)).toBeUndefined();
    await t.act(t.sam, 1);
  });

  test("during the call: the outcome is unknown, and the same key finishes it", async () => {
    await stopAt("");
    await Promise.all([t.kernel.tidy(), t.kernel.tidy()]);
    expect((await t.kinds(1)).filter((k) => k === "unknown")).toHaveLength(2);
    expect((await t.waiting(1))?.note).toStartWith("The server stopped before the answer arrived.");
    await t.kernel.unsettled.retry(t.sam, await idOf(1));
    expect(pay.refunds).toHaveLength(1);
    expect((await t.get(1)).values.status).toBe("refunded");
  });

  test("one that is still going isn't given up on", async () => {
    await stopAt("");
    await t.system.write((tx) => tx.query("UPDATE unchained.calls SET started_at = now()"));
    await t.kernel.tidy();
    expect(await t.waiting(1)).toMatchObject({ status: "running", canRetry: false });
    await expect(t.kernel.unsettled.retry(t.sam, await idOf(1))).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(
      t.kernel.unsettled.settle(t.sam, await idOf(1), { done: false, reason: REASON }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  test("what was sent can't be swapped in the database", async () => {
    pay.mood = "drops";
    await expect(t.act(t.sam, 1)).rejects.toMatchObject(UNKNOWN);
    await expect(t.act(t.sam, 2)).rejects.toMatchObject(UNKNOWN);
    await t.system.write((tx) =>
      tx.query(`UPDATE unchained.calls a SET sent = b.sent FROM unchained.calls b
                WHERE a.record = '1' AND b.record = '2'`),
    );
    expect(await t.waiting(1)).toMatchObject({ canRetry: false });
    await expect(t.kernel.unsettled.retry(t.sam, await idOf(1))).rejects.toMatchObject({
      code: "conflict",
    });
    expect(pay.seen).toHaveLength(2);
  });
});

describe("approvals", () => {
  test("an approved call with an unknown outcome is finished without a new approval", async () => {
    const id = pending(await t.act(t.mia, LARGE));
    const ben = await t.as("manager", "ben@shop.test");
    expect(pay.seen).toEqual([]);
    pay.mood = "drops";
    await expect(t.kernel.approvals.decide(t.mia, id, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(t.kernel.approvals.decide(ben, id, true)).rejects.toMatchObject(UNKNOWN);
    expect(await request(id)).toMatchObject({ status: "unknown", decidedBy: "manager" });
    await expect(t.kernel.approvals.decide(ben, id, true)).rejects.toMatchObject({
      code: "conflict",
    });
    // Who decided keeps seeing it. Others with the same role don't.
    expect(await t.kernel.approvals.get(ben, id)).toMatchObject({ status: "unknown" });
    const kim = await t.as("manager", "kim@shop.test");
    await expect(t.kernel.approvals.get(kim, id)).rejects.toMatchObject({ code: "not_found" });
    pay.mood = "fine";
    await t.kernel.unsettled.retry(ben, await idOf(LARGE, ben));
    expect(pay.refunds).toHaveLength(1);
    expect(await request(id)).toMatchObject({
      ...{ status: "done", note: "Refund re_1 is on its way" },
      link: { label: "Open the refund" },
    });
    const story = await t.story(LARGE);
    // "denied" is the requester, who tried to approve it.
    expect(story.map((e) => `${e.kind}`).join(" ")).toBe(
      "proposed denied started unknown started succeeded",
    );
    expect(story.slice(2).every((e) => e.proposal === id && e.approvedById === ben.id)).toBe(true);
  });

  test("a request stays waiting while another call holds its record", async () => {
    const ben = await t.as("manager", "ben@shop.test");
    const id = pending(await t.act(t.mia, LARGE));
    pay.mood = "drops";
    await expect(t.act(t.mia, LARGE, "send_receipt")).rejects.toMatchObject(UNKNOWN);
    await expect(t.kernel.approvals.decide(ben, id, true)).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await request(id))?.status).toBe("pending");
    await t.kernel.unsettled.settle(ben, await idOf(LARGE), { done: true, reason: REASON });
    pay.mood = "fine";
    expect(await t.kernel.approvals.decide(ben, id, true)).toMatchObject({
      message: "Refund re_2 is on its way",
    });
  });

  test("a person's answer also ends the request", async () => {
    const ben = await t.as("manager", "ben@shop.test");
    const id = pending(await t.act(t.mia, LARGE));
    pay.mood = "deaf";
    await expect(t.kernel.approvals.decide(ben, id, true)).rejects.toMatchObject(UNKNOWN);
    await t.kernel.unsettled.settle(ben, await idOf(LARGE), { done: false, reason: REASON });
    expect(await request(id)).toMatchObject({ status: "failed" });
  });

  test("agents only propose, and aren't told what the action says", async () => {
    const { token } = await t.kernel.createAgent(t.sam, {
      ...{ name: "Helper", resources: ["orders"], canPropose: true, days: 1 },
    });
    const agent = (await t.kernel.store.agents.byToken(token)) as Agent;
    const { version } = await t.get(1);
    const ask = (input: object) =>
      t.kernel.actions.run(agent, "orders", "1", "refund", { input, reason: REASON, version });
    await expect(ask({ note: "x", pin: "1" })).rejects.toMatchObject({ code: "forbidden" });
    const id = pending(await ask({ note: "x" }));
    expect(pay.seen).toEqual([]);
    await t.kernel.approvals.decide(t.sam, id, true);
    expect(pay.refunds).toHaveLength(1);
    expect(await t.kernel.approvals.ofAgent(agent)).toMatchObject([{ status: "done", note: null }]);
  });
});

describe("many at once", () => {
  const bulk = async (ids: number[]) =>
    t.kernel.actions.bulk(t.mia, "orders", "refund", {
      records: await Promise.all(
        ids.map(async (id) => ({ id: String(id), version: (await t.get(id)).version })),
      ),
      ...{ input: { note: "" }, reason: REASON },
    });

  test("each has its own key and outcome", async () => {
    expect(await bulk([1, 2, 3, LARGE])).toMatchObject({ done: 3, pending: 1, unknown: 0 });
    expect(new Set(pay.refunds.map((r) => r.key)).size).toBe(3);
  });

  test("stops at the first unknown outcome", async () => {
    pay.arrived = async () => {
      // From the next request on: this one's answer is settled already.
      pay.mood = "drops";
    };
    const res = await bulk([1, 2, 3, 4]);
    expect(res).toMatchObject({ done: 1, unknown: 1, failed: 2 });
    expect(res.results.map((r) => r.status)).toEqual(["done", "unknown", "failed", "failed"]);
    expect(pay.seen).toHaveLength(2);
    expect(await t.kinds(3)).toEqual([]);
  });
});

test("no more are started once the others took too long", async () => {
  const records = await Promise.all(
    [1, 2, 3].map(async (id) => ({ id: String(id), version: (await t.get(id)).version })),
  );
  const now = Date.now;
  pay.arrived = async () => {
    Date.now = () => now() + 46_000;
  };
  const body = { records, input: { note: "" }, reason: REASON };
  const res = await t.kernel.actions.bulk(t.mia, "orders", "refund", body).finally(() => {
    Date.now = now;
  });
  expect(res).toMatchObject({ done: 1, failed: 2, unknown: 0 });
  expect(pay.seen).toHaveLength(1);
});

describe("endpoints", () => {
  const call = (input: object, who: Human = t.sam) =>
    t.kernel.endpoints.call(who, "send_voucher", { input, reason: REASON });
  const input = { email: "jo@example.test", cents: 500 };

  test("save what the service answered and return only what run does", async () => {
    expect(await call(input)).toEqual({ status: "done", result: { voucher: "re_1" } });
    expect((await t.get(1)).values.refund).toBe("re_1");
    expect(pay.seen[0]?.body).toBe(JSON.stringify({ ...input, checked: 1 }));
  });

  test("the same input waits for its outcome, other input doesn't", async () => {
    pay.mood = "drops";
    await expect(call(input)).rejects.toMatchObject(UNKNOWN);
    pay.mood = "fine";
    await expect(call(input, t.mia)).rejects.toMatchObject({ code: "conflict" });
    await call({ ...input, cents: 600 });
    const [open] = await t.kernel.unsettled.list(t.sam);
    expect(open).toMatchObject({ actionLabel: "Send a voucher", input: { email: "••••••" } });
    await t.kernel.unsettled.retry(t.sam, open?.id ?? "");
    expect(pay.refunds).toHaveLength(2);
    expect((await t.kinds("send_voucher")).join(" ")).toBe(
      "started unknown started succeeded started succeeded",
    );
  });

  test("can need approval", async () => {
    const id = pending(await call({ ...input, cents: 5000 }));
    expect(pay.seen).toEqual([]);
    await t.kernel.approvals.decide(t.mia, id, true);
    expect(pay.refunds).toHaveLength(1);
  });
});

test("people hear about an unknown outcome, and can settle it over HTTP", async () => {
  const handler = createHandler(t.kernel, {
    auth: { mode: "dev" },
    origin: ORIGIN,
    assets: new Map(),
  });
  const sam = browser(handler);
  await sam.post("/login", { email: t.sam.email });
  const { version } = await t.get(1);
  pay.mood = "drops";
  const body = { input: { note: "" }, reason: REASON, version };
  const res = await sam.post("/r/orders/1/refund", body);
  expect(res).toMatchObject({ status: 500, body: { code: "unknown" } });
  await t.kernel.notifier.catchUp();
  const { items } = await t.kernel.notifications(t.sam);
  expect(items[0]).toMatchObject({
    ...{ text: "Nobody knows whether this was done: Refund (Orders)", link: "/r/orders/1" },
  });
  const open = (await sam.get("/calls")).body as { id: string }[];
  const path = `/calls/${open[0]?.id}`;
  expect((await sam.post(`${path}/settle`, { reason: REASON })).status).toBe(422);
  pay.mood = "fine";
  expect((await sam.post(`${path}/retry`)).body).toMatchObject({
    message: "Refund re_1 is on its way",
  });
  expect((await sam.post(`${path}/settle`, { done: true, reason: REASON })).status).toBe(404);
});
