import { AppError, action, resource, type Service } from "unchained";
import { z } from "zod";

/** Once this many dollars of an order went back, more needs a second person. */
const REFUND_LIMIT = 200;

/** `payments` is the service that sends the money back. See main.ts. */
export const refund = (payments: Service) =>
  action({
    label: "Refund",
    description: `Give back all or part of what was paid. Above $${REFUND_LIMIT} in total, a manager has to approve.`,
    access: ["staff"],
    agents: "propose",
    input: z.object({
      amount: z
        .number()
        .positive()
        .multipleOf(0.01, "Use whole cents")
        .describe("Amount in dollars"),
      cause: z.enum(["damaged", "late", "returned", "wrong_item"]),
    }),
    approval: {
      by: ["manager"],
      // The total, or a large refund could go out in small parts.
      when: ({ record, input }) => Number(record.refunded) + Number(input.amount) > REFUND_LIMIT,
    },
    available: (order) =>
      ["paid", "shipped", "delivered"].includes(String(order.status)) &&
      Number(order.refunded) < Number(order.total),
    call: {
      // For how long the service remembers a key. Until then it is safe to try again.
      retryHours: 24,
      check: async ({ record, input, sql }) => {
        const left = Number(record.total) - Number(record.refunded);
        // Half a cent of room, because these aren't exact decimals.
        if (input.amount > left + 0.005) {
          throw new AppError("invalid", `There is only $${left.toFixed(2)} left to refund.`);
        }
        const [order] = await sql<{ payment_id: string }>`
          SELECT payment_id FROM orders WHERE id = ${record.id}`;
        return { payment: order?.payment_id };
      },
      send: ({ input, checked, key, signal }) =>
        payments("POST", "refunds", {
          body: { payment: checked.payment, amount: input.amount },
          answer: z.object({ id: z.string() }),
          key,
          signal,
        }),
    },
    // The money is on its way, so this only writes it down. It may run twice for one refund.
    run: async ({ record, input, requester, sql, result }) => {
      await sql`INSERT INTO refunds (order_id, amount, cause, payment_refund_id, requested_by)
                VALUES (${record.id}, ${input.amount}, ${input.cause}, ${result.id}, ${requester.name})
                ON CONFLICT (payment_refund_id) DO NOTHING`;
      await sql`UPDATE orders
                SET refunded = r.amount,
                  status = CASE WHEN r.amount >= total THEN 'refunded' ELSE status END
                FROM (SELECT sum(amount) AS amount FROM refunds WHERE order_id = ${record.id}) r
                WHERE id = ${record.id}`;
      return { message: `$${input.amount.toFixed(2)} is on its way back. Refund ${result.id}.` };
    },
  });

export const refunds = resource({
  label: "Refunds",
  group: "Sales",
  description: "Money that went back to customers.",
  table: "refunds",
  // Its number at the payment service means nothing to anyone here.
  title: (refund, links) => `$${refund.amount} for ${links.order_id}`,
  columns: ["order_id", "amount", "cause", "payment_refund_id", "requested_by", "created_at"],
  display: {
    payment_refund_id: { label: "Payment number", help: "Its number at the payment service" },
    amount: { format: { currency: "USD" } },
  },
  links: { order_id: "orders" },
  search: ["payment_refund_id"],
  sort: { column: "created_at", direction: "desc" },
  read: ["staff"],
});
