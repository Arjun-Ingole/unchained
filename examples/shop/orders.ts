import { action, resource } from "unchained";
import { z } from "zod";
import { refund } from "./refunds.ts";

export const orders = resource({
  label: "Orders",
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
  links: { customer_id: "customers" },
  search: ["number", "tracking_code"],
  sort: { column: "placed_at", direction: "desc" },
  read: ["staff"],
  export: { access: ["manager"] },
  actions: {
    ship: action({
      label: "Mark as shipped",
      description: "The parcel is with the carrier.",
      access: ["staff"],
      input: z.object({ tracking_code: z.string().min(6).max(40) }),
      available: (order) => order.status === "paid",
      run: ({ input, update }) => update({ status: "shipped", tracking_code: input.tracking_code }),
    }),
    change_address: action({
      label: "Change address",
      description: "Only until the order is shipped.",
      access: ["staff"],
      agents: "propose",
      input: z.object({ shipping_address: z.string().min(10).max(300) }),
      available: (order) => order.status === "pending" || order.status === "paid",
      run: ({ input, update }) => update({ shipping_address: input.shipping_address }),
    }),
    refund,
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
  description: "What was bought, at the price of that day.",
  table: "order_items",
  title: "product_name",
  columns: ["product_name", "order_id", "product_id", "quantity", "unit_price"],
  links: { order_id: "orders", product_id: "products" },
  search: ["product_name"],
  read: ["staff"],
});
