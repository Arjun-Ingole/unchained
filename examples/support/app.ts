import { type Db, defineApp } from "unchained";
import { invoices, subscriptions } from "./billing.ts";
import { customers, notes } from "./customers.ts";
import { today } from "./dashboard.ts";
import { credits, features, workspaces } from "./workspaces.ts";

export const supportApp = (main: Db) =>
  defineApp({
    name: "Support",
    databases: { main },
    // The menu shows them in this order, under the group each of them names.
    resources: { customers, workspaces, notes, features, subscriptions, invoices, credits },
    dashboards: { today },
    auditors: ["lead"],
    admins: ["admin"],
  });

/** Who you can be while developing. */
export const people = [
  { email: "mina@support.test", name: "Mina Sol", roles: ["support"] },
  { email: "jonas@support.test", name: "Jonas Lund", roles: ["support", "lead"] },
  { email: "ada@support.test", name: "Ada Reeve", roles: ["support", "admin"] },
];
