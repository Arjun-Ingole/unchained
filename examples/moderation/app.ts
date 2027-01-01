import { type Db, defineApp } from "unchained";
import { overview } from "./dashboard.ts";
import { posts, reports } from "./posts.ts";
import { users, warnings } from "./users.ts";

export const moderationApp = (main: Db) =>
  defineApp({
    name: "Moderation",
    databases: { main },
    resources: { posts, reports, users, warnings },
    dashboards: { overview },
    pages: {
      review: {
        label: "Review",
        description: "Reported posts, one after the other.",
        read: ["moderator"],
        component: import.meta.resolve("./pages/review.tsx"),
      },
    },
    auditors: ["lead"],
    admins: ["admin"],
  });

/** Who you can be while developing. */
export const people = [
  { email: "tess@moderation.test", name: "Tess Arlow", roles: ["moderator"] },
  { email: "omar@moderation.test", name: "Omar Finch", roles: ["moderator", "lead"] },
  { email: "ines@moderation.test", name: "Ines Marsh", roles: ["moderator", "admin"] },
];
