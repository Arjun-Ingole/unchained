import { createOnce, daysAgo, madeUp } from "made-up";
import type { Db } from "unchained";
import { FINE, HARMFUL } from "./sample-posts.ts";

/* A made-up gardening community's database, as Rails would create it in SQLite. */

const SCHEMA = `
CREATE TABLE users (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  username varchar(40) NOT NULL UNIQUE,
  email varchar NOT NULL,
  status varchar DEFAULT 'active' NOT NULL CHECK (status IN ('active', 'banned')),
  warnings_count integer DEFAULT 0 NOT NULL,
  created_at datetime(6) NOT NULL
);
CREATE TABLE posts (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  user_id integer NOT NULL REFERENCES users (id),
  title varchar NOT NULL,
  body text NOT NULL,
  status varchar DEFAULT 'published' NOT NULL CHECK (status IN ('published', 'removed')),
  removed_for varchar,
  open_reports_count integer DEFAULT 0 NOT NULL,
  reviewed_at datetime(6),
  created_at datetime(6) NOT NULL
);
CREATE INDEX index_posts_on_user_id ON posts (user_id);
CREATE INDEX index_posts_on_open_reports_count ON posts (open_reports_count);
CREATE INDEX index_posts_on_created_at ON posts (created_at);
CREATE TABLE reports (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  post_id integer NOT NULL REFERENCES posts (id),
  reporter_id integer NOT NULL REFERENCES users (id),
  reason varchar NOT NULL,
  note text,
  status varchar DEFAULT 'open' NOT NULL CHECK (status IN ('open', 'upheld', 'dismissed')),
  decided_by varchar,
  decided_at datetime(6),
  created_at datetime(6) NOT NULL
);
CREATE INDEX index_reports_on_post_id ON reports (post_id);
CREATE INDEX index_reports_on_created_at ON reports (created_at);
CREATE TABLE warnings (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  user_id integer NOT NULL REFERENCES users (id),
  message text NOT NULL,
  given_by varchar NOT NULL,
  created_at datetime(6) NOT NULL
);
CREATE INDEX index_warnings_on_user_id ON warnings (user_id);
`;

const MODERATORS = ["Tess Arlow", "Omar Finch", "Ines Marsh"];
const REASONS = ["spam", "scam", "harassment", "private", "unrelated"];
const NOTES = ["I saw this in three other places too.", "Please have a look.", "Not again."];

/** 900 users, 2,600 posts, and about 20 of them waiting for a moderator. */
export const fill = (db: Db) =>
  createOnce(db, SCHEMA, () => {
    const m = madeUp(23);
    /** As Rails writes it. */
    const at = (days: number) => daysAgo(days).replace("T", " ").replace("Z", "");

    const users = m.ages(900, 700).map((age) => {
      const { handle } = m.person();
      return {
        username: handle.replace(".", m.pick(["_", "-", ""])),
        email: `${handle}@example.test`,
        status: "active",
        warnings_count: 0,
        created_at: at(age + 1),
      };
    });
    const reports: Record<string, unknown>[] = [];
    const warnings: Record<string, unknown>[] = [];

    const posts = m.ages(2600, 400).map((age, n) => {
      const harmful = m.chance(0.06);
      // A few people write most of what gets removed.
      const author = harmful && m.chance(0.6) ? m.number(0, 14) * 20 : m.number(0, 500);
      const post = m.pick(harmful ? HARMFUL : FINE);
      const reported = harmful || m.chance(0.05);
      const waiting = reported && age < 16;
      const decided = Math.max(0, age - m.between(0.1, 2));
      const count = !reported ? 0 : harmful ? m.number(1, 7) : m.pick([1, 1, 1, 2]);
      const by = m.pick(MODERATORS);
      for (let i = 0; i < count; i++) {
        const reason = post.rule && m.chance(0.85) ? post.rule : m.pick(REASONS);
        reports.push({
          post_id: n + 1,
          reporter_id: m.number(1, 500),
          reason,
          note: m.chance(0.3) ? m.pick(NOTES) : null,
          status: waiting ? "open" : harmful ? "upheld" : "dismissed",
          decided_by: waiting ? null : by,
          decided_at: waiting ? null : at(decided),
          created_at: at(age * m.between(0.6, 1)),
        });
      }
      const user = users[author] as (typeof users)[number];
      if (harmful && !waiting && m.chance(0.5)) {
        user.warnings_count++;
        if (user.warnings_count > 3) user.status = "banned";
        warnings.push({
          user_id: author + 1,
          message: `We removed your post "${post.title}". Please read the rules before you post again.`,
          given_by: by,
          created_at: at(decided),
        });
      }
      return {
        user_id: author + 1,
        title: post.title,
        body: post.body,
        status: harmful && !waiting ? "removed" : "published",
        removed_for: harmful && !waiting ? post.rule : null,
        open_reports_count: waiting ? count : 0,
        reviewed_at: reported && !waiting ? at(decided) : null,
        created_at: at(age),
      };
    });
    return { users, posts, reports, warnings };
  });
