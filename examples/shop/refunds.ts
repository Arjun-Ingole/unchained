import { AppError, action, resource } from "unchained";
import { z } from "zod";

/** Refunds above this many dollars need a second person. */
const REFUND_LIMIT = 200;

export const refund = action({
  label: "Refund",
  description: `Give back all or part of what was paid. Above $${REFUND_LIMIT}, a manager has to approve.`,
  access: ["staff"],
  agents: "propose",
  input: z.object({
    amount: z.number().positive().describe("Amount in dollars"),
    cause: z.enum(["damaged", "late", "returned", "wrong_item"]),
  }),
  approval: { by: ["manager"], when: ({ input }) => Number(input.amount) > REFUND_LIMIT },
  available: (order) =>
    ["paid", "shipped", "delivered"].includes(String(order.status)) &&
    Number(order.refunded) < Number(order.total),
  /*
   * This only saves the refund. Don't call a payment provider from here: everything in `run` is
   * one transaction, and if that fails afterwards, the money would be gone without a trace.
   * The refund stays "pending" until the part of your shop that talks to the provider has sent
   * it. Let that part pass on the refund's id, so that trying again never pays twice.
   */
  run: async ({ record, input, requester, sql }) => {
    const left = Number(record.total) - Number(record.refunded);
    // Half a cent of room, because these aren't exact decimals.
    if (input.amount > left + 0.005) {
      throw new AppError("invalid", `There is only $${left.toFixed(2)} left to refund.`);
    }
    await sql`INSERT INTO refunds (order_id, amount, cause, requested_by)
              VALUES (${record.id}, ${input.amount}, ${input.cause}, ${requester.name})`;
    await sql`UPDATE orders SET refunded = refunded + ${input.amount},
                status = CASE WHEN refunded + ${input.amount} >= total THEN 'refunded' ELSE status END
              WHERE id = ${record.id}`;
  },
});

export const refunds = resource({
  label: "Refunds",
  description: "Money going back to customers. Pending ones haven't been sent yet.",
  table: "refunds",
  title: "id",
  columns: ["order_id", "status", "amount", "cause", "requested_by", "created_at"],
  links: { order_id: "orders" },
  sort: { column: "created_at", direction: "desc" },
  read: ["staff"],
});
