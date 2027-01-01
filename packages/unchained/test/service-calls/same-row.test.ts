import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { z } from "zod";
import { pglite } from "../../src/db/pglite.ts";
import {
  type AppDef,
  action,
  type Db,
  type Human,
  Kernel,
  readSchema,
  resource,
  service,
} from "../../src/index.ts";
import { add, everyDatabase } from "../conformance/databases.ts";
import { emptyDatabase } from "../empty-database.ts";
import { SECRET } from "../setup.ts";
import { ACCESS_KEY, type Payments, paymentService } from "./payments.ts";

const REASON = "The customer asked for it";

/** Several resources over one table, each naming its rows in another way, on two servers. */
everyDatabase((target) => {
  let pay: Payments;
  let system: Db;
  let kernels: Kernel[] = [];
  let mia: Human;
  let schema: string;

  const shop = (db: Db): AppDef => {
    const call = service({
      ...{ name: "Payments", url: pay.url, headers: { Authorization: `Bearer ${ACCESS_KEY}` } },
    });
    const refund = action({
      ...{ label: "Refund", description: "Sends the money back.", access: ["manager"] },
      call: {
        ...{ seconds: 20, retryHours: 24 },
        send: ({ key, signal }) =>
          call("POST", "refunds", { body: {}, answer: z.object({ id: z.string() }), key, signal }),
      },
      run: ({ update }) => update({ status: "refunded" }),
    });
    const lines = (table: string, primaryKey?: string | string[]) =>
      resource({
        ...{ label: "Lines", table, title: "code", read: ["manager"], actions: { refund } },
        ...{ columns: ["purchase", "line", "code", "status"] },
        ...(primaryKey ? { primaryKey } : {}),
      });
    return {
      name: "Shop",
      databases: { main: db, again: db },
      resources: {
        lines: lines("purchase_lines"),
        qualified: lines(`${schema}.purchase_lines`),
        reversed: lines("purchase_lines", ["line", "purchase"]),
        by_code: lines("purchase_lines", "code"),
        other_name: { ...lines("purchase_lines"), db: "again" },
        returns: lines("return_lines"),
      },
      auditors: ["auditor"],
    };
  };

  beforeAll(async () => {
    pay = await paymentService();
    const columns = `purchase varchar(20) NOT NULL, line integer NOT NULL,
      code varchar(20) NOT NULL, status varchar(20) NOT NULL`;
    await target.db.write(async (tx) => {
      await tx.query(`CREATE TABLE purchase_lines (${columns}, PRIMARY KEY (purchase, line))`);
      await tx.query(`CREATE TABLE return_lines (${columns}, PRIMARY KEY (purchase, line))`);
      await tx.query(`CREATE TABLE loose_lines (${columns})`);
    });
    for (const table of ["purchase_lines", "return_lines"]) {
      const row = (n: number) => ({ purchase: "a,b", line: n, code: `c${n}`, status: "paid" });
      await add(target.db, table, [row(1), row(2), row(3), row(4)]);
    }
    schema = (await readSchema(target.db)).find((t) => t.name === "purchase_lines")?.schema ?? "";
    system = pglite(await emptyDatabase());
    kernels = [];
    for (const db of [target.db, target.other]) {
      kernels.push(await Kernel.create(shop(db), { system, secret: SECRET }));
    }
    const people = kernels[0]?.store.people;
    await people?.upsert({ email: "mia@shop.test", name: "Mia", roles: ["manager"] });
    mia = (await people?.byEmail("mia@shop.test")) as Human;
  }, 60_000);
  afterAll(() => pay.stop());
  beforeEach(() => {
    pay.mood = "fine";
    pay.seen.length = 0;
  });

  const idOf = (name: string, n: number) =>
    ({ reversed: `${n},a%2Cb`, by_code: `c${n}` })[name] ?? `a%2Cb,${n}`;
  const refund = async (name: string, n: number, k = 0) => {
    const kernel = kernels[k] as Kernel;
    const { version } = await kernel.records.get(mia, name, idOf(name, n));
    const body = { reason: REASON, version };
    return kernel.actions.run(mia, name, idOf(name, n), "refund", body);
  };
  const SAME = ["lines", "qualified", "reversed", "by_code", "other_name"];

  test("one row is refunded once, through whichever resource and server", async () => {
    pay.arrived = () => Bun.sleep(150);
    const all = await Promise.allSettled(SAME.map((name, i) => refund(name, 1, i % 2)));
    pay.arrived = async () => {};
    expect(pay.seen).toHaveLength(1);
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of all) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "conflict" });
    }
  });

  test("an unknown outcome holds the row for all of them, and nothing else", async () => {
    pay.mood = "drops";
    await expect(refund("by_code", 2)).rejects.toMatchObject({ code: "unknown" });
    pay.mood = "fine";
    for (const name of SAME) {
      await expect(refund(name, 2, 1)).rejects.toMatchObject({ code: "conflict" });
    }
    expect(pay.seen).toHaveLength(1);
    // The same key in another table is another row, and so is the next line.
    await refund("returns", 2, 1);
    await refund("lines", 3, 1);
    expect(pay.seen).toHaveLength(3);
  });

  test("a call from before rows were held by name holds its row too", async () => {
    pay.mood = "drops";
    await expect(refund("lines", 4)).rejects.toMatchObject({ code: "unknown" });
    pay.mood = "fine";
    await system.write((tx) => tx.query("UPDATE unchained.calls SET target = NULL"));
    for (const name of SAME) {
      await expect(refund(name, 4, 1)).rejects.toMatchObject({ code: "conflict" });
    }
    expect(pay.seen).toHaveLength(1);
    await refund("returns", 4, 1);
  });

  test("a table without a key can't be called about under two names", async () => {
    const start = (...keys: string[]) => {
      const def = shop(target.db);
      const line = def.resources.lines as NonNullable<AppDef["resources"][string]>;
      const resources = Object.fromEntries(
        keys.map((primaryKey, i) => [`r${i}`, { ...line, table: "loose_lines", primaryKey }]),
      );
      return Kernel.create({ ...def, resources }, { system, secret: SECRET });
    };
    await expect(start("code", "line")).rejects.toThrow("give them the same primaryKey");
    await start("code", "code");
  });
});
