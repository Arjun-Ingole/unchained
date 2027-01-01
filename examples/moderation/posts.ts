import { action, resource, type Sql } from "unchained";
import { z } from "zod";
import { ruleNames } from "./rules.ts";

/** Everyone who reported the post gets the same answer. */
const closeReports = (sql: Sql, post: unknown, status: string, by: string, at: Date) =>
  sql`UPDATE reports SET status = ${status}, decided_by = ${by}, decided_at = ${at}
      WHERE post_id = ${post} AND status = 'open'`;

export const posts = resource({
  label: "Posts",
  table: "posts",
  title: "title",
  columns: [
    "title",
    "status",
    "user_id",
    "open_reports_count",
    "removed_for",
    "created_at",
    "reviewed_at",
    "body",
  ],
  display: { user_id: { label: "Author" }, body: { format: "multiline" } },
  links: { user_id: "users" },
  search: ["title", "body"],
  sort: { column: "created_at", direction: "desc" },
  read: ["moderator"],
  actions: {
    leave_up: action({
      label: "Leave up",
      description: "The post is fine. Closes its reports.",
      access: ["moderator"],
      agents: "propose",
      bulk: true,
      available: (post) => Number(post.open_reports_count) > 0,
      run: async ({ record, requester, sql }) => {
        const now = new Date();
        await closeReports(sql, record.id, "dismissed", requester.name, now);
        await sql`UPDATE posts SET open_reports_count = 0, reviewed_at = ${now}
                  WHERE id = ${record.id}`;
      },
    }),
    remove: action({
      label: "Remove",
      description: "Nobody but moderators can read it any more. Closes its reports.",
      access: ["moderator"],
      agents: "propose",
      danger: true,
      input: z.object({ rule: z.enum(ruleNames) }),
      available: (post) => post.status === "published",
      run: async ({ record, input, requester, sql }) => {
        const now = new Date();
        await closeReports(sql, record.id, "upheld", requester.name, now);
        await sql`UPDATE posts SET status = 'removed', removed_for = ${input.rule},
                    open_reports_count = 0, reviewed_at = ${now}
                  WHERE id = ${record.id}`;
      },
    }),
    reopen: action({
      label: "Review again",
      description: "Undoes the last decision: the post is back, and so are its reports.",
      access: ["moderator"],
      available: (post) => post.reviewed_at !== null && Number(post.open_reports_count) === 0,
      run: async ({ record, sql }) => {
        const opened = await sql`
          UPDATE reports SET status = 'open', decided_by = NULL, decided_at = NULL
          WHERE post_id = ${record.id}
            AND decided_at = (SELECT reviewed_at FROM posts WHERE id = ${record.id})
          RETURNING id`;
        await sql`UPDATE posts SET status = 'published', removed_for = NULL, reviewed_at = NULL,
                    open_reports_count = ${opened.length}
                  WHERE id = ${record.id}`;
      },
    }),
  },
});

export const reports = resource({
  label: "Reports",
  description: "What people told us about a post.",
  table: "reports",
  title: "reason",
  columns: [
    "reason",
    "status",
    "post_id",
    "reporter_id",
    "note",
    "created_at",
    "decided_by",
    "decided_at",
  ],
  // An open report isn't good news, which is what "open" would be taken for.
  display: { status: { status: { waiting: ["open"] } } },
  links: { post_id: "posts", reporter_id: "users" },
  sort: { column: "created_at", direction: "desc" },
  read: ["moderator"],
});
