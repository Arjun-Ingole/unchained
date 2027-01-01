# Community moderation

Work that is a queue, not a table: look at a reported post, decide, and go on to the next. The made-up community has 2,600 posts in a SQLite file, so there is no database server at all.

```sh
bun install
bun examples/moderation/main.ts    # http://localhost:3000
```

## Who you can be

| Person | Can |
| --- | --- |
| Tess, moderator | Leave posts up, remove them, undo that, and warn users |
| Omar, lead | Also ban users, see their email addresses and read the audit log |
| Ines, admin | The same as Tess, and manage who has which role |

## Two minutes

1. Sign in as **Tess** and open **Review**.
2. Press `l` to leave a post up, or `r` and a number to remove it. `j` and `k` move without deciding.
3. Press `u` to take the last decision back. The post returns with its reports.
4. Click the name of an author who had posts removed before. Tess can **warn** them.
5. Switch to **Omar**: on the same page, he can also **ban** them.

## Let an agent suggest decisions

Under **Agents**, make one with access to posts and reports that may ask for changes, and connect it to an AI program that speaks MCP. Ask it to go through the posts with open reports. What it suggests appears under **Requests**, where you approve or reject each one. It can't remove anything itself.

## Where to look

| File | Shows |
| --- | --- |
| [posts.ts](posts.ts) | Decisions that also answer every report, and how to undo them |
| [pages/review.tsx](pages/review.tsx) | A page of your own that uses those same actions, with shortcuts |
| [pages/post-to-review.tsx](pages/post-to-review.tsx) | Showing records, counts and links on such a page |
| [users.ts](users.ts) | An action for some roles only, and a hidden column |
| [moderation.test.ts](moderation.test.ts) | Testing who can do what, also for agents |

The page needs no server code: it reads and decides through the definitions in `posts.ts`, so the same rules apply there, in the list of posts and for agents.

Delete `.data` to start over. `main.ts` starts the app, and `sample-data.ts` only makes up the database.
