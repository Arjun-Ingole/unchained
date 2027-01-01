import { type Db, defineApp, type Service } from "unchained";
import { customers } from "./customers.ts";
import { overview } from "./dashboard.ts";
import { orderItems, orders } from "./orders.ts";
import { products, stockMovements } from "./products.ts";
import { refunds } from "./refunds.ts";

/** `payments` is the service that refunds go through. */
export const shopApp = (main: Db, payments: Service) =>
  defineApp({
    name: "Shop",
    databases: { main },
    resources: {
      orders: orders(payments),
      customers,
      refunds,
      order_items: orderItems,
      products,
      stock_movements: stockMovements,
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
  { email: "wim@shop.test", name: "Wim Faro", roles: ["warehouse"] },
];
