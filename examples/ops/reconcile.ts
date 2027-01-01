import { AppError, type DashboardDef, endpoint, type PageDef } from "unchained";
import { z } from "zod";

/*
 * A page of our own: finding invoices that were marked as paid before anyone recorded the bank
 * reference, and filling those in many at a time. pages/reconcile.tsx is what people see.
 */

const FINANCE = ["finance", "finance_lead"];
// By number, not by key: an approver has to recognise these invoices.
const Entries = z
  .array(
    z.object({
      invoice: z.string().max(40).describe("Invoice number, such as INV-2012"),
      reference: z.string().min(4).max(60).describe("Bank reference"),
    }),
  )
  .min(1, "Fill in at least one reference")
  .max(50);

const Unreconciled = z.object({
  id: z.string(),
  number: z.string(),
  vendor: z.string(),
  amount: z.string(),
  currency: z.string(),
  due_date: z.string(),
});
export type Unreconciled = z.infer<typeof Unreconciled>;

export const endpoints = {
  unreconciled_invoices: endpoint({
    label: "Paid invoices without a payment",
    description: "Lists invoices marked as paid that have no bank reference, oldest first.",
    access: FINANCE,
    uses: ["invoices", "vendors"],
    agents: "read",
    output: z.array(Unreconciled),
    run: ({ sql }) => sql<Unreconciled>`
      SELECT i.id::text, i.number, v.name AS vendor, i.amount::text, i.currency, i.due_date::text
      FROM invoices i JOIN vendors v ON v.id = i.vendor_id
      LEFT JOIN payments p ON p.invoice_id = i.id
      WHERE i.status = 'paid' AND p.id IS NULL ORDER BY i.due_date, i.id LIMIT 50`,
  }),

  reconcile_invoices: endpoint({
    label: "Record bank references",
    description: "Adds the bank reference of payments that were already made.",
    access: FINANCE,
    uses: ["invoices"],
    input: z.object({ entries: Entries }),
    agents: "propose",
    change: {
      approval: { by: ["finance_lead"], when: ({ input }) => input.entries.length > 10 },
      // If one of these invoices is reopened or reconciled meanwhile, the request is outdated.
      basis: ({ input, sql }) => sql`
        SELECT i.id::text, i.status::text, i.amount::text, p.reference
        FROM invoices i LEFT JOIN payments p ON p.invoice_id = i.id
        WHERE i.number IN (SELECT e->>'invoice'
                       FROM jsonb_array_elements(${JSON.stringify(input.entries)}::text::jsonb) e)
        ORDER BY i.id`,
    },
    run: async ({ input, sql, user }) => {
      const added = await sql`
        INSERT INTO payments (invoice_id, reference, recorded_by)
        SELECT i.id, e->>'reference', ${user.email}
        FROM jsonb_array_elements(${JSON.stringify(input.entries)}::text::jsonb) e
        JOIN invoices i ON i.number = e->>'invoice' AND i.status = 'paid'
        RETURNING invoice_id`;
      // All or nothing: throwing undoes the references that were added above.
      if (added.length !== input.entries.length) {
        throw new AppError("conflict", "One of these invoices isn't paid. Load the list again.");
      }
      return { recorded: added.length };
    },
  }),
};

export const pages: Record<string, PageDef> = {
  reconcile: {
    label: "Reconcile payments",
    description: "Add missing bank references to paid invoices.",
    read: FINANCE,
    component: import.meta.resolve("./pages/reconcile.tsx"),
  },
};

export const dashboards: Record<string, DashboardDef> = {
  overview: {
    label: "Overview",
    description: "What needs paying, and what is stuck.",
    read: ["support", ...FINANCE],
    widgets: [
      {
        kind: "number",
        label: "Open invoices",
        resource: "invoices",
        measure: "count",
        filters: { status: "open" },
      },
      {
        kind: "number",
        label: "On hold",
        resource: "invoices",
        measure: "count",
        filters: { status: "on_hold" },
      },
      {
        kind: "number",
        label: "Active vendors",
        resource: "vendors",
        measure: "count",
        filters: { status: "active" },
      },
      {
        kind: "line",
        label: "Open amount by due week, USD",
        resource: "invoices",
        measure: "sum",
        column: "amount",
        groupBy: "due_date",
        interval: "week",
        filters: { status: "open", currency: "USD" },
      },
      {
        kind: "bar",
        label: "Invoices by status",
        resource: "invoices",
        measure: "count",
        groupBy: "status",
      },
      {
        kind: "table",
        label: "Due next",
        resource: "invoices",
        columns: ["number", "vendor_id", "amount", "currency", "due_date"],
        filters: { status: "open" },
        sort: "due_date",
        limit: 8,
      },
    ],
  },
};
