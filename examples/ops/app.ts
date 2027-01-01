import { action, type Db, defineApp, resource } from "unchained";
import { z } from "zod";
import { dashboards, endpoints, pages } from "./reconcile.ts";

const vendors = resource({
  label: "Vendors",
  description: "Companies we pay.",
  table: "vendors",
  title: "name",
  columns: ["name", "status", "category", "email", "country", "bank_account", "created_at"],
  search: ["name", "email"],
  sort: { column: "name", direction: "asc" },
  read: ["support", "finance", "finance_lead"],
  sensitive: { bank_account: ["finance", "finance_lead"] },
  create: {
    fields: ["name", "email", "category", "country", "bank_account"],
    access: ["finance", "finance_lead"],
    // Paying a made-up vendor is a classic fraud, so a second person checks every new one.
    approval: { by: ["finance_lead"] },
    agents: "propose",
  },
  edit: {
    fields: ["name", "email", "category", "country"],
    access: ["support", "finance", "finance_lead"],
    agents: "propose",
  },
  archive: { set: { status: "inactive" }, access: ["finance", "finance_lead"], bulk: true },
  export: { access: ["finance_lead"] },
  // New vendors in a file need the same approval as those added one by one.
  import: { access: ["finance", "finance_lead"] },
});

const invoices = resource({
  label: "Invoices",
  description: "Bills waiting to be paid, on hold or already paid.",
  table: "invoices",
  title: "number",
  columns: ["number", "vendor_id", "status", "amount", "currency", "due_date", "hold_note"],
  links: { vendor_id: "vendors" },
  search: ["number"],
  sort: { column: "due_date", direction: "asc" },
  read: ["support", "finance", "finance_lead"],
  create: {
    fields: ["number", "vendor_id", "amount", "currency", "due_date"],
    access: ["finance", "finance_lead"],
    approval: { by: ["finance_lead"], when: ({ input }) => Number(input.amount) > 5000 },
    agents: "propose",
  },
  edit: {
    fields: ["due_date"],
    access: ["finance", "finance_lead"],
    agents: "propose",
    bulk: true,
  },
  export: { access: ["finance", "finance_lead"] },
  import: { access: ["finance", "finance_lead"] },
  actions: {
    hold: action({
      label: "Put on hold",
      description: "Stop this invoice from being paid until it is released.",
      access: ["support", "finance", "finance_lead"],
      agents: "propose",
      bulk: true,
      input: z.object({
        note: z.string().min(3).max(500).describe("Note for the finance team"),
      }),
      available: (r) => r.status === "open",
      run: ({ input, update }) => update({ status: "on_hold", hold_note: input.note }),
    }),
    release: action({
      label: "Release hold",
      description: "Allow this invoice to be paid again.",
      access: ["finance", "finance_lead"],
      bulk: true,
      available: (r) => r.status === "on_hold",
      run: ({ update }) => update({ status: "open", hold_note: null }),
    }),
    mark_paid: action({
      label: "Mark as paid",
      description: "Record that this invoice was paid. Above 1,000 a finance lead must approve.",
      access: ["finance", "finance_lead"],
      approval: { by: ["finance_lead"], when: ({ record }) => Number(record.amount) > 1000 },
      input: z.object({ reference: z.string().min(4).max(60).describe("Bank reference") }),
      available: (r) => r.status === "open",
      run: async ({ record, input, requester, sql, update }) => {
        await update({ status: "paid" });
        await sql`INSERT INTO payments (invoice_id, reference, recorded_by)
                  VALUES (${record.id}::text::bigint, ${input.reference}, ${requester.email})`;
      },
    }),
  },
});

export const opsApp = (main: Db) =>
  defineApp({
    name: "Acme Ops",
    databases: { main },
    resources: { invoices, vendors },
    dashboards,
    endpoints,
    pages,
    auditors: ["finance_lead"],
    admins: ["admin"],
  });

export const people = [
  { email: "sam@acme.test", name: "Sam Okafor", roles: ["support"] },
  { email: "priya@acme.test", name: "Priya Nair", roles: ["finance"] },
  { email: "lena@acme.test", name: "Lena Fischer", roles: ["finance", "finance_lead"] },
  { email: "ana@acme.test", name: "Ana Ruiz", roles: ["admin"] },
];
