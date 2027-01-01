import { action, resource } from "unchained";
import { z } from "zod";

export const customers = resource({
  label: "Customers",
  group: "Accounts",
  description: "Everyone with an account in our product.",
  table: "users",
  title: "name",
  // The table also has a password_hash. What isn't listed here is never read.
  columns: [
    "name",
    "email",
    "status",
    "workspace_id",
    "role",
    "last_seen_at",
    "created_at",
    "phone",
  ],
  display: { email: { format: "email" } },
  links: { workspace_id: "workspaces" },
  // What a call is often about, although it belongs to their workspace.
  related: [
    { path: ["notes"] },
    { path: ["workspace_id", "subscriptions"], columns: ["plan", "status", "seats"] },
    { path: ["workspace_id", "invoices"] },
  ],
  search: ["name", "email"],
  sort: { column: "created_at", direction: "desc" },
  read: ["support"],
  sensitive: { phone: ["lead"] },
  edit: { fields: ["name", "email"], access: ["support"], agents: "propose" },
  actions: {
    add_note: action({
      label: "Add a note",
      description: "Leave something for the next person who helps this customer.",
      access: ["support"],
      input: z.object({
        topic: z.enum(["billing", "bug", "how_to", "account"]),
        body: z.string().min(1).max(2000).describe("Note"),
      }),
      run: async ({ record, input, requester, insert }) => {
        await insert("notes", { ...input, user_id: record.id, author: requester.name });
      },
    }),
    deactivate: action({
      label: "Deactivate",
      description: "They can't sign in any more. Nothing is deleted.",
      access: ["support"],
      danger: true,
      available: (customer) => customer.status !== "deactivated",
      run: ({ update }) => update({ status: "deactivated" }),
    }),
    reactivate: action({
      label: "Reactivate",
      description: "Let them sign in again.",
      access: ["support"],
      available: (customer) => customer.status === "deactivated",
      run: ({ update }) => update({ status: "active" }),
    }),
  },
});

export const notes = resource({
  label: "Notes",
  group: "Accounts",
  description: "What we talked about with customers.",
  table: "support_notes",
  title: "body",
  columns: ["body", "topic", "user_id", "author", "created_at"],
  display: { user_id: { label: "Customer" }, body: { label: "Note", format: "multiline" } },
  links: { user_id: "customers" },
  search: ["body"],
  sort: { column: "created_at", direction: "desc" },
  read: ["support"],
});
