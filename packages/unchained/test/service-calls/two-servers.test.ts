import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Db, database, Kernel } from "../../src/index.ts";
import { SERVERS, type Server, temporaryDatabase } from "../servers.ts";
import { SECRET } from "../setup.ts";
import { createShop, REASON, shopApp } from "./app.ts";
import { type Payments, paymentService } from "./payments.ts";
import { type Shop, shop } from "./shop.ts";

/**
 * Two copies of the app, as behind a balancer, with their records on a full Postgres server and
 * the shop on each kind of server. This is where transactions and calls really overlap.
 */
for (const server of Object.keys(SERVERS) as Server[]) {
  describe.skipIf(!SERVERS[server] || !SERVERS.Postgres)(`two servers over ${server}`, () => {
    const made: Awaited<ReturnType<typeof temporaryDatabase>>[] = [];
    const open: Db[] = [];
    let pay: Payments;
    let t: Shop;
    let other: Kernel;
    let company: Db;
    beforeAll(async () => {
      pay = await paymentService();
      made.push(await temporaryDatabase(server), await temporaryDatabase("Postgres"));
      const connect = (i: number) => {
        const db = database(made[i]?.url ?? "", { max: 6 });
        open.push(db);
        return db;
      };
      company = connect(0);
      await createShop(company);
      t = await shop(company, pay, { system: connect(1) });
      other = await Kernel.create(shopApp(connect(0), pay), {
        ...{ system: connect(1), secret: SECRET },
      });
    }, 60_000);
    afterAll(async () => {
      pay?.stop();
      for (const db of open) await db.close();
      for (const { drop } of made) await drop();
    }, 60_000);

    const body = async (id: number) => ({
      ...{ input: { note: "" }, reason: REASON, version: (await t.get(id)).version },
    });
    const wins = (all: PromiseSettledResult<unknown>[]) =>
      all.filter((r) => r.status === "fulfilled").length;

    test("twelve people refunding one order at once refund it once", async () => {
      const paid = pay.refunds.length;
      const order = await body(1);
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, (_, i) =>
          (i % 2 ? t.kernel : other).actions.run(t.sam, "orders", "1", "refund", order),
        ),
      );
      expect(wins(results)).toBe(1);
      for (const r of results) {
        if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "conflict" });
      }
      expect(pay.refunds).toHaveLength(paid + 1);
      expect(pay.seen).toHaveLength(paid + 1);
    });

    test("someone who looked before the refund can't do it again after it", async () => {
      const paid = pay.refunds.length;
      const order = await body(2);
      await t.kernel.actions.run(t.sam, "orders", "2", "refund", order);
      const again = other.actions.run(t.mia, "orders", "2", "refund", order);
      await expect(again).rejects.toMatchObject({ code: "conflict" });
      expect(pay.refunds).toHaveLength(paid + 1);
    });

    test("trying again on both servers at once sends one request", async () => {
      pay.mood = "drops";
      const run = t.kernel.actions.run(t.sam, "orders", "3", "refund", await body(3));
      await expect(run).rejects.toMatchObject({ code: "unknown" });
      pay.mood = "fine";
      const [paid, sent] = [pay.refunds.length, pay.seen.length];
      const id = (await t.waiting(3))?.id ?? "";
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, (_, i) =>
          (i % 2 ? t.kernel : other).unsettled.retry(i % 3 ? t.sam : t.mia, id),
        ),
      );
      expect(wins(results)).toBe(1);
      expect(pay.refunds).toHaveLength(paid);
      expect(pay.seen).toHaveLength(sent + 1);
      expect((await t.get(3)).values.status).toBe("refunded");
      expect(await t.kinds(3)).toEqual(["started", "unknown", "started", "succeeded"]);
    });

    test("no transaction or lock is open during a call", async () => {
      const arrived = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      pay.arrived = async () => {
        arrived.resolve();
        await go.promise;
      };
      const running = t.kernel.actions.run(t.sam, "orders", "4", "refund", await body(4));
      await arrived.promise;
      // The same row, other records, the audit log and people's access all still work.
      await company.write((tx) => tx.query("UPDATE orders SET total = 12 WHERE id = 4"));
      const five = await other.records.get(t.sam, "orders", "5");
      await other.actions.run(t.sam, "orders", "5", "close", {
        ...{ reason: REASON, version: five.version },
      });
      await other.store.people.change(async () => {});
      expect((await other.unsettled.list(t.sam))[0]).toMatchObject({ status: "running" });
      if (server === "Postgres") {
        const [open] = await company.read((tx) =>
          tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND state LIKE 'idle in transaction%'`),
        );
        expect(open?.n).toBe(0);
      }
      go.resolve();
      pay.arrived = async () => {};
      await running;
      const { values } = await t.get(4);
      expect([values.status, Number(values.total)]).toEqual(["refunded", 12]);
    });

    test("a server killed during a call leaves it for someone on the other one", async () => {
      const arrived = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      pay.arrived = async () => {
        arrived.resolve();
        await go.promise;
      };
      const urls = [made[0]?.url ?? "", made[1]?.url ?? "", pay.url];
      const script = join(import.meta.dir, "killed.ts");
      const child = Bun.spawn(["bun", script, ...urls, SECRET, "7"], { stdio: ["ignore", 2, 2] });
      await arrived.promise;
      child.kill("SIGKILL");
      await child.exited;
      go.resolve();
      pay.arrived = async () => {};
      await expect(t.act(t.mia, 7)).rejects.toMatchObject({ code: "conflict" });
      await other.tidy();
      expect((await t.waiting(7))?.status).toBe("running");
      await other.store.transaction((tx) =>
        tx.query("UPDATE unchained.calls SET started_at = now() - interval '6 minutes'"),
      );
      await Promise.all([t.kernel.tidy(), other.tidy()]);
      const open = await t.waiting(7);
      expect(open).toMatchObject({ status: "unknown", canRetry: true });
      const reply = await other.unsettled.retry(t.sam, open?.id ?? "");
      const made7 = pay.refunds.filter((r) => r.body.payment === "pay_7");
      expect(made7).toHaveLength(1);
      expect(reply?.message).toBe(`Refund ${made7[0]?.id} is on its way`);
      expect(await t.kinds(7)).toEqual(["started", "unknown", "started", "succeeded"]);
    });

    test("an answer that comes after someone else took over isn't saved twice", async () => {
      pay.mood = "fine";
      const arrived = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      pay.arrived = async () => {
        pay.arrived = async () => {};
        arrived.resolve();
        await go.promise;
      };
      const slow = t.kernel.actions.run(t.sam, "orders", "6", "refund", await body(6));
      await arrived.promise;
      // As if this server had been frozen for minutes: the other one gives up on it and goes on.
      await other.store.transaction((tx) =>
        tx.query("UPDATE unchained.calls SET started_at = now() - interval '6 minutes'"),
      );
      await other.tidy();
      const id = (await t.waiting(6))?.id ?? "";
      const paid = pay.refunds.length;
      await other.unsettled.retry(t.mia, id);
      go.resolve();
      await expect(slow).rejects.toMatchObject({ code: "unknown" });
      expect(pay.refunds).toHaveLength(paid + 1);
      const kinds = await t.kinds(6);
      expect(kinds.filter((k) => k === "succeeded")).toHaveLength(1);
      expect(await t.waiting(6)).toBeUndefined();
    });
  });
}
