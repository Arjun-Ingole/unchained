import { AppError, action, resource } from "unchained";
import { z } from "zod";

/** Dollars per seat and month. */
export const PRICES = { free: 0, team: 12, business: 29 };

export const subscriptions = resource({
  label: "Subscriptions",
  group: "Billing",
  description: "The plan each workspace is on.",
  table: "subscriptions",
  title: "reference",
  columns: [
    "reference",
    "workspace_id",
    "status",
    "plan",
    "seats",
    "monthly_price",
    "trial_ends_on",
    "created_at",
  ],
  links: { workspace_id: "workspaces" },
  display: { monthly_price: { format: { currency: "USD" } } },
  search: ["reference"],
  sort: { column: "created_at", direction: "desc" },
  read: ["support"],
  actions: {
    extend_trial: action({
      label: "Extend trial",
      description: "Give them more time to decide, up to 30 days from now.",
      access: ["support"],
      agents: "propose",
      bulk: true,
      input: z.object({ days: z.number().int().min(1).max(30).describe("Extra days") }),
      available: (subscription) => subscription.status === "trialing",
      run: async ({ record, input, update }) => {
        const ends = new Date(String(record.trial_ends_on));
        ends.setUTCDate(ends.getUTCDate() + input.days);
        if (ends.getTime() > Date.now() + 30 * 86_400_000) {
          throw new AppError("invalid", "That is more than 30 days from now.");
        }
        await update({ trial_ends_on: ends.toISOString().slice(0, 10) });
      },
    }),
    change_plan: action({
      label: "Change plan",
      description: "Starts right away. The next invoice uses the new price.",
      access: ["support"],
      agents: "propose",
      input: z.object({
        plan: z.enum(["free", "team", "business"]),
        seats: z.number().int().min(1).max(1000),
      }),
      start: ({ plan, seats }) => ({ plan, seats }),
      available: (subscription) => subscription.status !== "cancelled",
      run: ({ input, update }) =>
        update({
          plan: input.plan,
          seats: input.seats,
          monthly_price: PRICES[input.plan] * input.seats,
        }),
    }),
  },
});

export const invoices = resource({
  label: "Invoices",
  group: "Billing",
  table: "invoices",
  title: "number",
  columns: ["number", "workspace_id", "status", "amount", "issued_on", "due_on"],
  links: { workspace_id: "workspaces" },
  display: {
    amount: { format: { currency: "USD" } },
    // "Open" would be taken for good news.
    status: { status: { waiting: ["open"], done: ["paid"], bad: ["overdue"] } },
  },
  search: ["number"],
  sort: { column: "issued_on", direction: "desc" },
  read: ["support"],
  export: { access: ["lead"] },
});
