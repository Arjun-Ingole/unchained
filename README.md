# Unchained (working name)

A code-first TypeScript framework for internal tools. Describe a table you already have and get a fast UI, an HTTP API and an MCP server for AI agents, all behind the same permissions, approvals and audit log.

Early and unreleased: read [Before production](#before-production) first. The goals are in [OBJECTIVE.md](OBJECTIVE.md).

## Try it

```sh
bun install
bun dev        # http://localhost:3000, with an embedded database and made-up data
bun run check  # types, lint and tests
```

This starts [a customer support tool](examples/support). Development mode lets you pick who to be:

| Person | Can |
| --- | --- |
| Mina, support | Look up and correct customers, extend trials, change plans, give credit |
| Jonas, lead | Also approve larger credits and read the audit log |
| Ada, admin | The same as Mina, and manage people and their roles |

Its README has a two-minute tour. There are more examples to copy from:

- [examples/shop](examples/shop): orders, refunds, prices and stock
- [examples/moderation](examples/moderation): a review queue on a page of its own, over a SQLite file

## Start with your own database

```sh
bun run new ../my-tools
```

It asks for the address of a Postgres, MySQL or MariaDB database or a SQLite file, or takes it from `DATABASE_URL`, lets you choose tables and starts an app over them. Without a database it makes one up. You get a small project of your own, with one readable file per table.

- It only reads your database, and warns you if the database user can do more than that. The address goes into `.env` and nowhere else.
- Nobody can change data unless you say so, and the app only runs on your computer until you set up sign-in.
- Columns that look like secrets are left out, and personal data is for admins only. This goes by the names, so check the files.
- Keys and times that your app fills in, as Prisma and Drizzle do, are recognised. Check the guesses.
- Tables need a primary key. Views can be read if one of their columns is called `id`.
- In the new project, `bun run unchained add <table>` writes a file for another table. It never changes yours.

`bun run new --help` lists the options for running it without questions.

## Define a tool

```ts
const invoices = resource({
  label: "Invoices",
  table: "invoices",                    // an existing table; its schema is never changed
  title: "number",
  columns: ["number", "vendor_id", "status", "amount", "due_date"],
  links: { vendor_id: "vendors" },      // another resource, even in another database
  search: ["number"],
  read: ["support", "finance"],
  create: { fields: ["number", "vendor_id", "amount", "due_date"], access: ["finance"] },
  edit: { fields: ["due_date"], access: ["finance"], agents: "propose", bulk: true },
  export: { access: ["finance_lead"] },
  import: { access: ["finance"] },      // from a CSV file, under the rules of create and edit
  actions: {
    mark_paid: action({
      label: "Mark as paid",
      description: "Record that this invoice was paid.",
      access: ["finance"],
      approval: { by: ["finance_lead"], when: ({ record }) => Number(record.amount) > 1000 },
      run: ({ update }) => update({ status: "paid" }),
    }),
  },
});
```

Column types, options and keys come from the database. A misspelled column stops the app from starting. Also in the definition:

- `scope`: which rows a person may see
- `sensitive`: columns masked for everyone except some roles
- `archive`: soft delete. There is no permanent delete.
- `group`: a heading in the menu that several resources share
- `mfa: true`: an action that needs two-factor sign-in
- `defaults`, `touch`, `choices`, `display` and `computed`: what the database doesn't say, such as who fills in `updated_at`, or what a column is called. See [Fitting your tables](docs/tables.md)
- `call`: work in another service, such as a refund, [without doing it twice](docs/service-calls.md)

**Importing.** People drop a CSV file, say which column goes where and see every change and every problem before anything is saved. Up to 5,000 rows are then saved in one transaction: all of them or none. Importing gives no rights of its own. Each row must be allowed by `create` or `edit`, and if one needs approval, the whole file waits for it, with every change shown to whoever decides. Every record gets its own entry in the audit log.

**Saved views.** Anyone can name the filters, sorting and columns they are looking at, keep that to themselves or share it. A view never gives access to anything.

The [examples](examples) are complete apps, with dashboards, tests and [a custom page](examples/moderation/pages/review.tsx).

## Run it

```ts
await serve(app, {
  system: postgres(process.env.SYSTEM_DATABASE_URL), // where Unchained keeps its own records
  secret: process.env.UNCHAINED_SECRET,              // openssl rand -hex 32
  auth: google({ clientId, clientSecret, allowedDomains: ["example.com"] }),
  origin: "https://tools.example.com",
});
```

- **Sign-in:** `google()`, any OpenID Connect provider with `mode: "oidc"`, or your own with `mode: "custom"`. Register `<origin>/auth/callback` with the provider. Unknown people are refused unless you set `join`.
- **The secret** signs the audit log and encrypts stored secrets. Keep it outside the database. If you lose or change it, the log can't be verified and people must set up two-factor again.
- **People:** add the first admin from code with `kernel.store.people.upsert(...)`. Once an admin changes someone in the app, the app decides and code no longer overrides it.
- **Databases:** Postgres, MySQL, MariaDB and SQLite, several at once if you like. See [docs/databases.md](docs/databases.md) for what differs and which rights to give. Each can have a read `replica`, used for lists, counts and exports, never for changes.

## How it stays safe

- **One path to the data.** The UI, API and agents all go through the same kernel.
- **Nothing by default.** Roles, columns, actions, exports and agent access must all be listed.
- **Agents propose, people approve.** An agent has part of its owner's access, never sees sensitive columns and can't run a change.
- **No self-approval.** When an action needs approval, the requester can't give it, not even through an agent.
- **No stale changes.** If a record changed after someone looked at it, their change stops.
- **Every change has a reason.** The audit log records who, why, before and after. It is append-only, and each entry is signed together with the one before.

Code you write in `run` is trusted and can execute any SQL its database user can. Give that user only the rights it needs. The full rules are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Before production

- Sign-in was tested against a simulated provider, not a real Google, Okta or Entra account.
- No outside security audit has been done. AI agents wrote and reviewed this code.
- An admin can add a second account and approve their own work with it. That is logged, not prevented. Keep admins few.
- Rate limits count per process, so several servers allow several times as much.
- Keep audit checkpoints somewhere else with the `anchor` option. Without them, entries cut off the end of the log can go unnoticed.
- There are no upgrade guarantees yet, and no invitation emails.

## Working on it

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the structure and [docs/UI.md](docs/UI.md) the components, which you can also see at `/_components` in development.

```sh
bun e2e/records.ts && bun e2e/tables.ts                 # drives the app in Chrome
bun e2e/service-calls.ts                                # the same, with a service that loses answers
bun e2e/examples.ts                                     # opens the examples in Chrome; --save renews docs/images
TEST_POSTGRES_URL=postgres://... bun run test           # adds tests on a full Postgres server
```

`TEST_MYSQL_URL` and `TEST_MARIADB_URL` [do the same](docs/databases.md#testing-another-server) for those servers.

## Licence

[MIT](LICENSE)
