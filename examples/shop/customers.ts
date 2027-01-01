import { resource } from "unchained";

export const customers = resource({
  label: "Customers",
  group: "Sales",
  table: "customers",
  title: "name",
  columns: ["name", "email", "city", "country", "created_at"],
  display: { email: { format: "email" } },
  search: ["name", "email"],
  sort: { column: "created_at", direction: "desc" },
  read: ["staff"],
  edit: { fields: ["name", "email"], access: ["staff"], agents: "propose" },
});
