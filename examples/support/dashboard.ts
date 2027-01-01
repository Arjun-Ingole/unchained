import type { DashboardDef } from "unchained";

export const today: DashboardDef = {
  label: "Today",
  description: "Who needs a hand, and how the product is doing.",
  read: ["support"],
  widgets: [
    {
      kind: "number",
      label: "Paying workspaces",
      resource: "subscriptions",
      measure: "count",
      filters: { status: "active", plan: { not: "free" } },
    },
    {
      kind: "number",
      label: "Monthly revenue, $",
      resource: "subscriptions",
      measure: "sum",
      column: "monthly_price",
      filters: { status: "active" },
    },
    {
      kind: "number",
      label: "On trial",
      resource: "subscriptions",
      measure: "count",
      filters: { status: "trialing" },
    },
    {
      kind: "number",
      label: "Overdue invoices",
      resource: "invoices",
      measure: "count",
      filters: { status: "overdue" },
    },
    {
      kind: "line",
      label: "New customers",
      resource: "customers",
      measure: "count",
      groupBy: "created_at",
      interval: "week",
      // From the Monday half a year ago, so that the first week is a whole one.
      filters: { created_at: { gte: "week-26w" } },
    },
    {
      kind: "bar",
      label: "What people ask about",
      resource: "notes",
      measure: "count",
      groupBy: "topic",
    },
    {
      kind: "table",
      label: "Trials ending within a week",
      resource: "subscriptions",
      columns: ["reference", "workspace_id", "plan", "seats", "trial_ends_on"],
      filters: { status: "trialing", trial_ends_on: { gte: "today", lt: "today+7d" } },
      sort: "trial_ends_on",
      limit: 6,
    },
    {
      kind: "table",
      label: "Largest overdue invoices",
      resource: "invoices",
      columns: ["number", "workspace_id", "amount", "due_on"],
      filters: { status: "overdue" },
      sort: "amount",
      dir: "desc",
      limit: 6,
    },
  ],
};
