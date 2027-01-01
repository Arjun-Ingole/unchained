import { AppError, action, resource } from "unchained";
import { z } from "zod";

/** More credit than this many dollars in total needs a second person. */
const CREDIT_LIMIT = 100;
const FEATURES = ["new_editor", "audit_export", "single_sign_on", "api_v2"] as const;

export const workspaces = resource({
  label: "Workspaces",
  group: "Accounts",
  description: "A company or team, with its own members and subscription.",
  table: "workspaces",
  title: "name",
  columns: ["name", "slug", "credit_balance", "created_at"],
  display: { credit_balance: { label: "Credit", format: { currency: "USD" } } },
  search: ["name", "slug"],
  sort: { column: "created_at", direction: "desc" },
  read: ["support"],
  edit: { fields: ["name"], access: ["support"], agents: "propose" },
  actions: {
    give_credit: action({
      label: "Give credit",
      description: `Taken off their next invoices. Above $${CREDIT_LIMIT} in total, a lead has to approve.`,
      access: ["support"],
      agents: "propose",
      input: z.object({
        amount: z
          .number()
          .positive()
          .max(5000)
          .multipleOf(0.01, "Use whole cents")
          .describe("Amount in dollars"),
        note: z.string().min(1).max(200).describe("What the customer will read"),
        invoice_id: z.string().optional().describe("For an invoice"),
      }),
      links: { invoice_id: "invoices" },
      approval: {
        by: ["lead"],
        // With what they already have, or a large credit could be given in small parts.
        when: ({ record, input }) =>
          Number(record.credit_balance) + Number(input.amount) > CREDIT_LIMIT,
      },
      run: async ({ record, input, requester, insert, sql }) => {
        if (input.invoice_id) {
          const [own] = await sql`SELECT 1 FROM invoices
            WHERE id = ${input.invoice_id} AND workspace_id = ${record.id}`;
          if (!own) throw new AppError("invalid", "That invoice belongs to another workspace.");
        }
        await insert("credits", { ...input, workspace_id: record.id, given_by: requester.name });
        await sql`UPDATE workspaces SET credit_balance = credit_balance + ${input.amount}
                  WHERE id = ${record.id}`;
      },
    }),
    turn_on_feature: action({
      label: "Turn on a feature",
      description: "For this workspace only, before everyone else gets it.",
      access: ["support"],
      agents: "propose",
      bulk: true,
      input: z.object({ feature: z.enum(FEATURES) }),
      run: async ({ record, input, sql }) => {
        await sql`INSERT INTO workspace_features (workspace_id, feature, enabled)
                  VALUES (${record.id}, ${input.feature}, true)
                  ON CONFLICT (workspace_id, feature) DO UPDATE SET enabled = true, changed_at = now()`;
      },
    }),
  },
});

export const features = resource({
  label: "Features",
  group: "Accounts",
  description: "Features that were switched on or off for one workspace.",
  table: "workspace_features",
  title: ["feature", "workspace_id"],
  columns: ["feature", "workspace_id", "enabled", "changed_at"],
  choices: { feature: [...FEATURES] },
  links: { workspace_id: "workspaces" },
  search: ["feature"],
  sort: { column: "changed_at", direction: "desc" },
  read: ["support"],
  edit: { fields: ["enabled"], access: ["support"] },
});

export const credits = resource({
  label: "Credits",
  group: "Billing",
  description: "Money we gave back, and why.",
  table: "credits",
  title: "note",
  columns: ["note", "workspace_id", "amount", "invoice_id", "given_by", "created_at"],
  display: { amount: { format: { currency: "USD" } } },
  links: { workspace_id: "workspaces", invoice_id: "invoices" },
  sort: { column: "created_at", direction: "desc" },
  read: ["support"],
});
