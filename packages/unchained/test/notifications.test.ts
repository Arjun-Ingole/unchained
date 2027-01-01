import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Human } from "../src/core/define.ts";
import { ORIGIN, setup } from "./setup.ts";

const REASON = "Paid by bank transfer this morning";
const HOOK_SECRET = "webhook-secret-webhook-secret-webhook";

let t: Awaited<ReturnType<typeof setup>>;
const received: { path: string; headers: Headers; body: string }[] = [];
let status = 200;
const receiver = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req): Promise<Response> {
    const path = new URL(req.url).pathname;
    received.push({ path, headers: req.headers, body: await req.text() });
    return new Response("ok", { status, headers: { Location: "/elsewhere" } });
  },
});
const at = (path: string) => `http://127.0.0.1:${receiver.port}${path}`;
let stop = () => {};

beforeAll(async () => {
  t = await setup((def) => ({
    ...def,
    admins: ["finance_lead"],
    notify: {
      webhooks: [
        { url: at("/json"), secret: HOOK_SECRET },
        { url: at("/slack"), format: "slack" },
      ],
    },
  }));
  stop = t.kernel.start(ORIGIN);
});
afterAll(() => {
  stop();
  receiver.stop(true);
});

const until = async (done: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await done()) return;
    await Bun.sleep(25);
  }
  throw new Error("waited too long");
};
/** How many webhook messages are waiting. */
const outbox = async (where: string) => {
  const r = await t.systemPg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM unchained.webhook_outbox WHERE ${where}`,
  );
  return r.rows[0]?.n;
};
const inbox = async (h: Human) => {
  await t.kernel.notifier.catchUp();
  return t.kernel.notifications(h);
};
async function largeInvoice() {
  const { rows } = await t.kernel.records.list(t.lena, "invoices", {
    filters: { status: "open", amount: { gt: "1000" } },
  });
  return rows[0] as (typeof rows)[number];
}
let payments = 0;
async function requestPayment(h: Human) {
  const inv = await largeInvoice();
  const res = await t.kernel.actions.run(h, "invoices", inv.id, "mark_paid", {
    // An exact copy of a waiting request would be refused.
    input: { reference: `BANK-SECRET-9-${payments++}` },
    reason: REASON,
    version: inv.version,
  });
  return { inv, id: res.status === "pending" ? res.proposal : "" };
}

describe("in the app", () => {
  test("a request reaches only those who can decide it, and the answer its requester", async () => {
    const { inv, id } = await requestPayment(t.priya);
    const lena = await inbox(t.lena);
    expect(lena.items[0]).toMatchObject({
      ...{ type: "request", read: false, link: `/requests?id=${id}` },
      text: `Priya Nair asks for approval: Mark as paid ${inv.values.number}`,
    });
    expect((await inbox(t.sam)).items).toEqual([]);
    expect((await inbox(t.priya)).items).toEqual([]);

    await t.kernel.approvals.decide(t.lena, id, true);
    const [answer, ...rest] = (await inbox(t.priya)).items;
    expect(answer).toMatchObject({ type: "approved", link: `/requests?id=${id}` });
    expect(answer?.text).toStartWith("Lena Fischer approved your request");
    expect(rest).toEqual([]);
    expect((await inbox(t.sam)).items).toEqual([]);
  });

  test("an approver isn't asked to decide their own request", async () => {
    const before = (await inbox(t.lena)).items.length;
    const { id } = await requestPayment(t.lena);
    expect((await inbox(t.lena)).items).toHaveLength(before);
    expect(id).not.toBe("");
  });

  test("an agent's request reaches its owner, who isn't told about their own answer", async () => {
    const { actor } = await t.agent(t.sam, ["vendors"]);
    const v = await t.kernel.records.get(actor, "vendors", "5");
    const res = await t.kernel.actions.run(actor, "vendors", "5", "edit", {
      ...{ input: { country: "FR" }, reason: REASON, version: v.version },
    });
    const before = await inbox(t.sam);
    expect(before.items[0]).toMatchObject({ type: "request" });
    expect(before.items[1]).toMatchObject({ type: "agent" });
    await t.kernel.approvals.decide(t.sam, res.status === "pending" ? res.proposal : "", true);
    expect((await inbox(t.sam)).items).toHaveLength(before.items.length);
  });

  test("people hear about changes to their access, and admins about requests for it", async () => {
    await t.kernel.people.setRoles(t.lena, t.sam.id, ["support", "finance"], ["support"], REASON);
    expect((await inbox(t.sam)).items[0]).toMatchObject({ type: "access" });
    await t.kernel.people.setRoles(t.lena, t.sam.id, ["support"], ["support", "finance"], REASON);
    await t.kernel.roleRequests.create(t.sam, { role: "finance", hours: 4, reason: REASON });
    expect((await inbox(t.lena)).items[0]).toMatchObject({
      type: "request",
      link: "/people?view=requests",
    });
    expect((await inbox(t.priya)).items.some((n) => n.link === "/people?view=requests")).toBe(
      false,
    );
  });

  test("someone who loses a resource no longer sees its notifications", async () => {
    await requestPayment(t.priya);
    expect((await inbox(t.lena)).items.some((n) => n.resource === "invoices")).toBe(true);
    const without = await t.kernel.notifications({ ...t.lena, roles: ["intern"] });
    expect(without.items.some((n) => n.resource)).toBe(false);
  });

  test("reading is per person", async () => {
    const mine = await inbox(t.lena);
    const other = (await inbox(t.sam)).unread;
    const { notifications } = t.kernel.store;
    await notifications.markRead(t.lena.id, [mine.items[0]?.id ?? 0]);
    expect((await inbox(t.lena)).unread).toBe(mine.unread - 1);
    await notifications.markRead(t.lena.id);
    expect((await inbox(t.lena)).unread).toBe(0);
    expect((await inbox(t.sam)).unread).toBe(other);
  });

  test("nothing is lost or repeated when two servers follow the same log", async () => {
    const before = (await inbox(t.lena)).items.length;
    const other = Object.create(t.kernel.notifier) as typeof t.kernel.notifier;
    await requestPayment(t.priya);
    await Promise.all([t.kernel.notifier.catchUp(), other.catchUp()]);
    expect((await inbox(t.lena)).items).toHaveLength(before + 1);
  });
});

describe("webhooks", () => {
  test("carry a valid signature and nothing that could be sensitive", async () => {
    // Everything so far was sent exactly once to each of the two receivers.
    await until(async () => (await outbox("true")) === 0);
    const ids = received.flatMap((r) => r.headers.get("webhook-id") ?? []);
    expect(new Set(ids).size).toBe(ids.length);
    expect(received).toHaveLength(ids.length * 2);
    received.length = 0;
    const { inv, id } = await requestPayment(t.priya);
    await until(() => received.length >= 2);
    const json = received.find((r) => r.path === "/json");
    const [msg, time] = [json?.headers.get("webhook-id"), json?.headers.get("webhook-timestamp")];
    const signature = createHmac("sha256", HOOK_SECRET)
      .update(`${msg}.${time}.${json?.body}`)
      .digest("base64");
    expect(json?.headers.get("webhook-signature")).toBe(`v1,${signature}`);
    expect(JSON.parse(json?.body ?? "")).toMatchObject({
      type: "request.created",
      data: { url: `${ORIGIN}/requests?id=${id}`, actor: "Priya Nair", record: inv.id },
    });
    const slack = received.find((r) => r.path === "/slack");
    expect(JSON.parse(slack?.body ?? "")).toEqual({
      text: `Priya Nair asks for approval: Mark as paid (Invoices) <${ORIGIN}/requests?id=${id}|Open>`,
    });
    for (const { body } of received) {
      for (const secret of ["BANK-SECRET-9", REASON, String(inv.values.number)]) {
        expect(body).not.toContain(secret);
      }
    }
  });

  test("a failing receiver never affects the change, and is tried again later", async () => {
    received.length = 0;
    status = 500;
    const { id } = await requestPayment(t.priya);
    await t.kernel.approvals.decide(t.lena, id, true);
    await until(() => received.length >= 4);
    await until(async () => (await outbox("next_at > now()")) === 4);
    status = 200;
    received.length = 0;
    await t.systemPg.exec("UPDATE unchained.webhook_outbox SET next_at = now()");
    await t.kernel.notifier.catchUp();
    await until(async () => received.length === 4 && (await outbox("true")) === 0);
  });

  test("redirects aren't followed", async () => {
    received.length = 0;
    status = 302;
    await requestPayment(t.priya);
    await until(() => received.length >= 2);
    await Bun.sleep(50);
    expect(received.some((r) => r.path === "/elsewhere")).toBe(false);
    status = 200;
  });

  test("need https and a real secret", async () => {
    const start = (webhook: { url: string; secret?: string }) =>
      setup((def) => ({ ...def, notify: { webhooks: [webhook] } }));
    await expect(start({ url: "http://example.com", secret: HOOK_SECRET })).rejects.toThrow(
      "https",
    );
    await expect(start({ url: "https://example.com", secret: "short" })).rejects.toThrow("secret");
  }, 30_000);
});

describe("what a notification gives away", () => {
  let lenaSees: Record<string, string> = {};
  const scoped = () =>
    setup((def) => ({
      ...def,
      resources: {
        ...def.resources,
        vendors: {
          ...(def.resources.vendors as NonNullable<typeof def.resources.vendors>),
          edit: { fields: ["country"], access: ["finance"], approval: { by: ["finance_lead"] } },
          scope: (h: Human) => (h.name.startsWith("Lena") ? lenaSees : {}),
        },
      },
    }));

  test("disappears when the record leaves someone's row scope, also for new records", async () => {
    lenaSees = {};
    const s = await scoped();
    await s.kernel.actions.create(s.priya, "vendors", {
      ...{ input: { name: "Secret Target Ltd" }, reason: "New vendor please" },
    });
    const v = await s.kernel.records.get(s.priya, "vendors", "1");
    await s.kernel.actions.run(s.priya, "vendors", "1", "edit", {
      ...{ input: { country: "FR" }, reason: REASON, version: v.version },
    });
    await s.kernel.notifier.catchUp();
    const before = await s.kernel.notifications(s.lena);
    expect(before.items.map((n) => n.text).join()).toMatch(/Northwind.*Secret Target/);
    expect(before.unread).toBe(2);

    lenaSees = { country: "ZZ" };
    const after = await s.kernel.notifications(s.lena);
    expect(after).toEqual({ unread: 0, items: [] });
  });

  test("takes the same number of queries however many there are", async () => {
    lenaSees = {};
    const s = await scoped();
    let queries = 0;
    const { store } = s.kernel;
    const conn = s.kernel.app.resources.get("vendors")?.conn;
    if (!conn) throw new Error("no connection");
    const real = conn.read;
    conn.read = (fn) => {
      queries++;
      return real(fn);
    };
    const ask = async (id: string) => {
      const v = await s.kernel.records.get(s.priya, "vendors", id);
      await s.kernel.actions.run(s.priya, "vendors", id, "edit", {
        ...{ input: { country: "FR" }, reason: REASON, version: v.version },
      });
    };
    const cost = async () => {
      await s.kernel.notifier.catchUp();
      queries = 0;
      await s.kernel.notifications(s.lena);
      return queries;
    };
    await ask("1");
    const one = await cost();
    for (const id of ["2", "3", "4", "5", "6"]) await ask(id);
    expect(await cost()).toBe(one);
    expect((await store.notifications.recent(s.lena.id)).length).toBe(6);
  });
});
