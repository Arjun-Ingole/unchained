# Unchained (working name)

Unchained makes internal tools over the database you already have: you describe a table in a few lines of TypeScript, and your team gets screens to find, read and fix its records. Sign-in, permissions, approvals and a log of every change are included, for people and for AI agents.

<!-- Screenshot. Take away this comment once the pictures are in docs/images:
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/support-customer-dark.webp">
  <img alt="A customer's record in an app for a support team" src="docs/images/support-customer-light.webp">
</picture>
-->

**Status: early.** It isn't on npm yet, and no person from outside has audited its security. Read [what to know first](#what-to-know-first) before you put real data behind it.

## Start in two minutes

You need [Bun](https://bun.com) 1.4 and, if you have one, the address of a Postgres, MySQL, MariaDB or SQLite database.

```sh
git clone https://github.com/Arjun-Ingole/unchained.git
cd unchained
bun install
bun run new ../my-tools
```

It asks for the database's address, lets you choose tables and starts the app. Press Enter instead of an address to try it with made-up data. Your database is only read, and nobody can change anything until you allow it. [More about this step](docs/start.md).

## What you write

One file per table. This one is about orders:

<!-- file: resources/orders.ts -->
```ts
import { action, resource } from "unchained";

export const orders = resource({
  label: "Orders",
  table: "orders", // a table you already have; its schema is never changed
  title: "number",
  columns: ["number", "customer_id", "status", "total", "placed_at"],
  links: { customer_id: "customers" },
  search: ["number"],
  read: ["support", "lead"],
  edit: { fields: ["status"], access: ["lead"] },
  actions: {
    cancel: action({
      label: "Cancel order",
      description: "Stop this order from being shipped.",
      access: ["support", "lead"],
      // Above this amount, someone else has to agree.
      approval: { by: ["lead"], when: ({ record }) => Number(record.total) > 500 },
      available: (record) => record.status === "open",
      run: ({ update }) => update({ status: "cancelled" }),
    }),
  },
});
```

Types, choices and keys come from the database. A misspelled column stops the app from starting.

## What you get

- **Lists and records:** search, filters, sorting, links between tables, bulk changes, CSV export and keyboard shortcuts.
- **Permissions** per table, row, column and action. What you don't list, nobody can see or do.
- **Actions and approvals:** a button that runs your code, and a second person where you want one.
- **An audit log:** who changed what, when and why, with the values before and after.
- **Sign-in** with Google or another OpenID Connect provider, and two-factor.
- **AI agents** over MCP. They see part of what their owner sees, and can only ask for a change.
- **Dashboards and your own React pages,** under the same permissions.

All of it is in the MIT-licensed code. There is no paid edition.

## What to know first

- **Not on npm.** You run it from a copy of this repository. There are no upgrade guarantees yet.
- **No outside security audit.** AI agents wrote and reviewed most of this code.
- **Sign-in was tested against a simulated provider,** not against real Google, Okta or Entra accounts.
- **The Docker image hasn't been built yet.** What it does was tested step by step [outside Docker](docs/deploying.md#what-was-tested).
- **It runs on Bun,** not on Node.js.

[SECURITY.md](SECURITY.md) lists what is protected and what isn't.

## Documentation

1. [Start with your database](docs/start.md)
2. [Define a resource](docs/resources.md)
3. [Permissions](docs/permissions.md)
4. [Actions and approvals](docs/actions.md)
5. [Sign-in and people](docs/sign-in.md)
6. [Deploying](docs/deploying.md)

[All pages](docs/README.md), including [fixing a problem](docs/troubleshooting.md), [every option](docs/reference.md) and [how it compares](docs/comparison.md) to Retool, Django admin and others.

To work on Unchained itself, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
