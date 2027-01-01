import { type Db, defineApp } from "unchained";
import { customers } from "./customers.ts";
import { overview } from "./dashboard.ts";
import { orderItems, orders } from "./orders.ts";
import { products, stockMovements } from "./products.ts";
import { refunds } from "./refunds.ts";

export const shopApp = (main: Db) =>
  defineApp({
    name: "Shop",
    databases: { main },
    resources: {
      orders,
      products,
      customers,
      refunds,
      stock_movements: stockMovements,
      order_items: orderItems,
    },
    dashboards: { overview },
    auditors: ["manager"],
    admins: ["admin"],
  });

/** Who you can be while developing. */
export const people = [
  { email: "bo@shop.test", name: "Bo Arden", roles: ["staff"] },
  { email: "carmen@shop.test", name: "Carmen Vale", roles: ["staff", "manager"] },
  { email: "ivo@shop.test", name: "Ivo Hart", roles: ["staff", "admin"] },
];
