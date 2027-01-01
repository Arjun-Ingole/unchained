import { action, resource } from "unchained";
import { z } from "zod";

export const users = resource({
  label: "Users",
  table: "users",
  title: "username",
  columns: ["username", "status", "warnings_count", "created_at", "email"],
  display: { email: { format: "email" } },
  search: ["username"],
  sort: { column: "created_at", direction: "desc" },
  read: ["moderator"],
  sensitive: { email: ["lead"] },
  actions: {
    warn: action({
      label: "Warn",
      description: "They see this the next time they open the site.",
      access: ["moderator"],
      input: z.object({ message: z.string().min(1).max(500) }),
      available: (user) => user.status === "active",
      run: async ({ record, input, requester, insert, sql }) => {
        await insert("warnings", {
          ...input,
          user_id: record.id,
          given_by: requester.name,
          created_at: new Date(),
        });
        await sql`UPDATE users SET warnings_count = warnings_count + 1 WHERE id = ${record.id}`;
      },
    }),
    ban: action({
      label: "Ban",
      description: "They can't sign in or post any more. What they wrote stays.",
      access: ["lead"],
      danger: true,
      available: (user) => user.status === "active",
      run: ({ update }) => update({ status: "banned" }),
    }),
    unban: action({
      label: "Lift the ban",
      description: "They can sign in and post again.",
      access: ["lead"],
      available: (user) => user.status === "banned",
      run: ({ update }) => update({ status: "active" }),
    }),
  },
});

export const warnings = resource({
  label: "Warnings",
  table: "warnings",
  title: "message",
  columns: ["message", "user_id", "given_by", "created_at"],
  links: { user_id: "users" },
  sort: { column: "created_at", direction: "desc" },
  read: ["moderator"],
});
