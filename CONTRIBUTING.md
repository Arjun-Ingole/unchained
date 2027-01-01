# Contributing

Unchained is early, so the most useful thing is to try it on a real schema and say where you got stuck. Open an issue with what you did, what you expected and the message you got. Leave out addresses, passwords and real data.

For a larger change, open an issue first, so nobody builds something that doesn't fit.

## Set up

You need [Bun](https://bun.com) 1.4.3.

```sh
bun install
bun dev          # an example app at http://localhost:3000, with made-up data
bun run check    # types, style and tests, all at once
```

In the example app you choose who to be; each person has other roles. Delete `examples/ops/.data` to start over.

| Command | What it does |
| --- | --- |
| `bun run test` | All tests, on embedded databases |
| `bun test packages/unchained/test/links.test.ts` | One file |
| `bunx biome check --write .` | Fixes the style |
| `bun e2e/records.ts` | Uses the app in Chrome. Run it when you change what people see |

Tests for full Postgres, MySQL and MariaDB servers run [when you give their addresses](docs/databases.md#testing-another-server). On GitHub they always run.

## Before you change code

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Its rules for safety and order of locks are binding. [docs/UI.md](docs/UI.md) is about screens.

- **Test what must be refused,** not only what works.
- **Anything with SQL** must work on Postgres, MySQL, MariaDB and SQLite.
- **Small files and small commits.** One idea each, with a subject like "Stop two admins from removing each other".

## Changing the documentation

Write for a developer who has a database, a team, and no time. Say what to do first. Be plain about what doesn't work.

The tests in `packages/unchained/test/docs` check every page:

- **TypeScript examples are compiled,** and definitions are started on a small shop database. An example is a whole file, or a part with a comment above it: `<!-- in: orders -->` puts it into the shop's `orders`, and `<!-- file: app.ts -->` makes it a file that other examples on the page can import.
- **Tables of options** under `<!-- options: … -->` must list every option of that type. So a new option needs a line in [docs/reference.md](docs/reference.md).
- **Messages** in [docs/troubleshooting.md](docs/troubleshooting.md) must still exist in the code.
- **Links** must lead somewhere.
