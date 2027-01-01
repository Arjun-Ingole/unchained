import { type AppDef, type Db, defineApp, type ResourceDef, resource } from "unchained";

/*
 * What a page's examples are put into when they don't show a whole app. A page that has its own
 * app.ts or resources/ uses those instead.
 */

const PEOPLE = ["support", "lead", "admin"];

export const bases = {
  customers: resource({
    label: "Customers",
    table: "customers",
    title: "name",
    columns: ["name", "email", "status", "country", "region", "created_at"],
    read: PEOPLE,
  }),
  subscriptions: resource({
    label: "Subscriptions",
    table: "subscriptions",
    title: "plan",
    columns: ["customer_id", "plan", "seats", "trial_ends_on", "started_at"],
    links: { customer_id: "customers" },
    read: PEOPLE,
  }),
  orders: resource({
    label: "Orders",
    table: "orders",
    title: "number",
    columns: ["number", "customer_id", "status", "total", "region", "note", "placed_at"],
    links: { customer_id: "customers" },
    read: PEOPLE,
  }),
} satisfies Record<string, ResourceDef>;

export const base = (main: Db): AppDef => ({
  name: "Shop tools",
  databases: { main },
  resources: bases,
  admins: ["admin"],
  auditors: ["admin"],
});

export const app = (main: Db) => defineApp(base(main));
