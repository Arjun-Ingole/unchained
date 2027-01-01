import { action, resource, type Service } from "unchained";
import { z } from "zod";
import { refund } from "./refunds.ts";

const monthBefore = (now: Date) => new Date(now.getTime() - 30 * 86_400_000).toISOString();

export const orders = (payments: Service) =>
  resource({
    label: "Orders",
    group: "Sales",
    table: "orders",
    title: "number",
    columns: [
      "number",
      "status",
      "customer_id",
      "total",
      "refunded",
      "placed_at",
      "shipping_address",
      "tracking_code",
    ],
    display: {
      total: { format: { currency: "USD" } },
      refunded: { format: { currency: "USD" } },
    },
    links: { customer_id: "customers" },
    search: ["number", "tracking_code"],
    sort: { column: "placed_at", direction: "desc" },
    read: ["staff", "warehouse"],
    // The warehouse sees what it has to send, and what it sent lately in case a parcel comes back.
    scope: (person, now) =>
      person.roles.includes("staff")
        ? {}
        : [{ status: "paid" }, { status: "shipped", placed_at: { gte: monthBefore(now) } }],
    export: { access: ["manager"] },
    edit: {
      fields: ["shipping_address"],
      access: ["staff"],
      agents: "propose",
      // After that the parcel is on its way to the old address.
      available: (order) => order.status === "pending" || order.status === "paid",
    },
    actions: {
      ship: action({
        label: "Mark as shipped",
        description: "The parcel is with the carrier.",
        access: ["staff", "warehouse"],
        input: z.object({ tracking_code: z.string().min(6).max(40) }),
        available: (order) => order.status === "paid",
        run: ({ input, update }) =>
          update({ status: "shipped", tracking_code: input.tracking_code }),
      }),
      refund: refund(payments),
      cancel: action({
        label: "Cancel",
        description: "For orders that were never paid. Refund the others.",
        access: ["staff"],
        danger: true,
        bulk: true,
        available: (order) => order.status === "pending",
        run: ({ update }) => update({ status: "cancelled" }),
      }),
    },
  });

export const orderItems = resource({
  label: "Order items",
  group: "Sales",
  description: "What was bought, at the price of that day.",
  table: "order_items",
  title: "product_name",
  columns: ["product_name", "order_id", "product_id", "quantity", "unit_price"],
  display: { unit_price: { format: { currency: "USD" } } },
  links: { order_id: "orders", product_id: "products" },
  search: ["product_name"],
  read: ["staff", "warehouse"],
});
