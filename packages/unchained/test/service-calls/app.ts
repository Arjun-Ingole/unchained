import { z } from "zod";
import {
  type AppDef,
  AppError,
  action,
  type Db,
  endpoint,
  resource,
  service,
} from "../../src/index.ts";
import { ACCESS_KEY, type Payments } from "./payments.ts";

export const REASON = "The parcel never arrived";
const STAFF = ["support", "manager"];
/** Long enough for a busy computer, short enough to wait for. */
export const SECONDS = 3;

/** Written so that every database accepts them. */
const TABLES = [
  `CREATE TABLE orders (
     id integer PRIMARY KEY, number varchar(40) NOT NULL, status varchar(20) NOT NULL,
     region varchar(20) NOT NULL, total decimal(12,2) NOT NULL, payment varchar(60),
     refund varchar(60), card varchar(60))`,
  `CREATE TABLE refunds (
     call_key varchar(64) PRIMARY KEY, order_id integer NOT NULL, amount decimal(12,2) NOT NULL)`,
];

/** A small shop whose refunds, letters and vouchers go through the payment provider. */
export function shopApp(company: Db, payments: Pick<Payments, "url">): AppDef {
  const pay = service({
    name: "The payment provider",
    url: payments.url,
    headers: () => ({ Authorization: `Bearer ${ACCESS_KEY}` }),
    problem: (body) => body?.error?.message,
  });
  const Refund = z.object({ id: z.string() });
  const orders = resource({
    label: "Orders",
    table: "orders",
    title: "number",
    columns: ["number", "status", "region", "total", "payment", "refund", "card"],
    read: STAFF,
    scope: (h): Record<string, string> => (h.roles.includes("manager") ? {} : { region: "north" }),
    sensitive: { card: ["manager"] },
    edit: { fields: ["region"], access: STAFF },
    actions: {
      refund: action({
        label: "Refund",
        description: "Sends the money back.",
        access: STAFF,
        agents: "propose",
        bulk: true,
        approval: { by: ["manager"], when: ({ record }) => Number(record.total) > 500 },
        input: z.object({ note: z.string().max(100), pin: z.string().optional() }),
        masked: ["pin"],
        available: (o) => o.status === "paid",
        call: {
          seconds: SECONDS,
          retryHours: 24,
          check: async ({ record, sql }) => {
            const [sum] = await sql<{ n: unknown }>`
              SELECT count(*) AS n FROM refunds WHERE order_id = ${Number(record.id)}`;
            if (Number(sum?.n)) throw new AppError("conflict", "There is a refund already.");
            return { cents: Math.round(Number(record.total) * 100) };
          },
          send: ({ record, input, checked, key, signal }) =>
            pay("POST", "/refunds", {
              body: { payment: record.payment, cents: String(checked.cents), note: input.note },
              ...{ answer: Refund.extend({ card: z.string() }), key, signal },
            }),
        },
        run: async ({ record, result, key, sql, update }) => {
          await update({ status: "refunded", refund: result.id, card: result.card });
          await sql`INSERT INTO refunds (call_key, order_id, amount)
                    VALUES (${key}, ${Number(record.id)}, ${String(record.total)})`;
          return {
            message: `Refund ${result.id} is on its way`,
            link: { label: "Open the refund", url: `https://pay.example.com/${result.id}` },
          };
        },
      }),
      /** The service ignores keys, and there is nothing to save. */
      send_receipt: action({
        label: "Send the receipt again",
        description: "Emails it to the customer.",
        access: STAFF,
        call: {
          seconds: SECONDS,
          send: ({ record, signal }) =>
            pay("POST", "/receipts", { body: { order: record.number }, answer: z.any(), signal }),
        },
      }),
      close: action({
        ...{ label: "Close", description: "Nothing left to do.", access: STAFF },
        run: async ({ update }) => {
          await update({ status: "closed" });
          return { message: "Closed", link: { label: "Bad", url: "javascript:alert(1)" } };
        },
      }),
    },
  });
  return {
    name: "Shop",
    databases: { main: company },
    resources: { orders },
    endpoints: {
      send_voucher: endpoint({
        label: "Send a voucher",
        description: "Emails a voucher to someone.",
        access: STAFF,
        uses: ["orders"],
        input: z.object({ email: z.string(), cents: z.number() }),
        masked: ["email"],
        change: {
          approval: { by: ["manager"], when: ({ input }) => input.cents > 1000 },
          basis: async () => "always the same",
        },
        call: {
          seconds: SECONDS,
          retryHours: 24,
          check: async ({ sql }) => (await sql`SELECT number FROM orders WHERE id = 1`).length,
          send: ({ input, checked, key, signal }) =>
            pay("POST", "/vouchers", {
              ...{ body: { ...input, checked }, answer: Refund, key, signal },
            }),
        },
        run: async ({ result, update }) => {
          await update("orders", "1", { refund: result.id });
          return { voucher: result.id };
        },
      }),
    },
    auditors: ["auditor"],
  };
}

export async function createShop(company: Db): Promise<void> {
  await company.write(async (tx) => {
    for (const statement of TABLES) await tx.query(statement);
    for (let id = 1; id <= 60; id++) {
      // The last ten are large, and another region's.
      const [region, total] = id <= 50 ? ["north", "40.50"] : ["south", "900.00"];
      await tx.query(
        `INSERT INTO orders (id, number, status, region, total, payment)
         VALUES (${id}, '#${1000 + id}', 'paid', '${region}', ${total}, 'pay_${id}')`,
      );
    }
  });
}
