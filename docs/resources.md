# Define a resource

A resource is a table people can use in the app. Each has its own file in `resources/` and a line in `app.ts`.

<!-- file: resources/customers.ts -->
```ts
import { resource } from "unchained";

export const customers = resource({
  label: "Customers",
  table: "customers",
  title: "name",
  columns: ["name", "email", "status", "country", "created_at"],
  search: ["name", "email"],
  sort: { column: "created_at", direction: "desc" },
  read: ["support", "admin"],
});
```

<!-- file: app.ts -->
```ts
import { type Db, defineApp } from "unchained";
import { customers } from "./resources/customers.ts";

export const app = (main: Db) =>
  defineApp({
    name: "Shop tools",
    databases: { main },
    resources: { customers },
    admins: ["admin"], // may manage people
    auditors: ["admin"], // may read the audit log
  });
```

The definition is checked against the database when the app starts. Anything that doesn't fit stops it, with a message that says what to change. All options are in the [reference](reference.md#resource). What your database can't say, such as who fills in `updated_at` or what a column should be called, is in [Fit your tables](tables.md).

## What people see

- **`label`** is the name in the menu. Buttons such as "New customer" use its singular, which you can set with `singular` if the guess is wrong. `description` explains it, also to AI agents.
- **`group`** puts it under a heading in the menu, together with others that name the same one.
- **`table`** can include a schema: `"billing.invoices"`.
- **`title`** is the column that names a record: in links, search results and requests. It must be in `columns`. [Records without a name](#titles) can have one made.
- **`columns`** are shown in this order. The key is always there too. A column that isn't listed is never shown or sent to anyone, except by code you write.
- **`search`** lists the columns the search box looks in. Without it there is no search box. Searching looks for the text anywhere in the value, so on big tables choose few columns. People can also press ⌘K to search all resources at once, by key too.
- **`sort`** is the order of the list. The default is the key, lowest first. On a big table, sort by a column with an index.

A column's label comes from its name: `created_at` becomes "Created". Its type decides how it is shown, filtered and edited. A column with a fixed set of values, such as a Postgres enum, becomes a list to choose from. You can give it [another name, a format](tables.md#names-and-formats) such as a currency, or [choices of your own](tables.md#choices).

## Titles

Some records have no name of their own, such as a refund, or who is in which team. Make one from several columns, or with a function:

<!-- in: subscriptions -->
```ts
title: ["customer_id", "plan"], // Maya Lindqvist · Team
```

<!-- in: orders -->
```ts
title: (order, links) => `${order.number} for ${links.customer_id}`,
```

- **A link stands for the title of the record it points to.** Someone who may not see that record gets a title without it. A function gets its key instead, such as `#12`.
- **A function gets what everyone sees of the record,** so no sensitive columns.
- **Lists can't be sorted by it.** When people pick one of these records, they search the columns in `search`, or else those the title is made from.

## Links to other tables

`links` says that a column holds another resource's key. People then see that record's title instead of a number, can open it, and pick it from a list when editing.

<!-- in: orders -->
```ts
links: { customer_id: "customers" },
```

It works both ways: a customer's page shows their orders. The other resource can be in another database, as long as the key has the same type. Someone who may not read customers sees the key and no title.

A record's page lists what links to it: a customer's orders, newest first if that is the order of the list. **New** starts one with the link filled in, for people who may create them.

**Records further away** take a `related`. Each step of its `path` is a link column, or a resource that links to where you are:

<!-- in: orders -->
```ts
related: [
  // The other things this order's customer has
  { path: ["customer_id", "subscriptions"], columns: ["plan", "seats"] },
],
```

- `["workspace_id", "invoices"]` on a customer: the invoices of their workspace.
- `["memberships", "workspace_id"]` on a customer: every workspace they are in, through the table that joins the two.
- `["transfers.sender_id"]`, with the column, if a resource links here more than once.
- `["orders"]` on its own puts a list that is there anyway first, and can give it a `label` or `columns`.

Nobody sees more this way: every step stays inside what the person may read, and their own rows. At most 100 records are followed at each step in between. The list then says there are more.

## Adding and editing

Nobody can change anything until you say who and which fields.

<!-- in: customers -->
```ts
create: { fields: ["name", "email", "country"], access: ["support"] },
edit: { fields: ["name", "email", "country"], access: ["support"], bulk: true },
```

- **Every change needs a reason** of at least 8 characters. It is kept in the audit log.
- **`create`** must list every column that is required and that nothing fills in. Your app may fill some in itself: say so in [`defaults`](tables.md#keys-and-times-your-app-fills-in). The app says at start if one is missing.
- **`bulk: true`** also offers the change for up to 100 selected records at once. Each is checked and logged on its own.
- **Someone else changed the record meanwhile?** Then the change stops, and the person sees what is different.

Both also take `approval`, `agents` and `mfa`, as any [action](actions.md) does.

An edit can have two limits of its own:

<!-- in: orders -->
```ts
edit: {
  fields: ["note", "total"],
  access: ["support", "lead"],
  only: { total: ["lead"] }, // others don't get this field
  available: (order) => order.status === "open", // after that, nobody can edit it
},
```

If one field has other conditions than the rest, make it an [action](actions.md).

## Archiving

There is no delete. `archive` sets columns that mark a record as gone:

<!-- in: customers -->
```ts
archive: { set: { status: "closed" }, access: ["lead"] },
```

It doesn't hide the record: filter the list by that column. The values are fixed, so to store the time of archiving, write an [action](actions.md) that sets it.

## Exporting

`export` adds a button that downloads the list, with its filters, as CSV or JSON.

<!-- in: customers -->
```ts
export: { access: ["lead"] },
```

An export needs a reason, is logged, and has at most 10,000 records. Sensitive columns stay hidden in it, whoever asks. Agents can't export.

## Importing

`import` lets people add and change records from a CSV file.

<!-- in: customers -->
```ts
create: { fields: ["name", "email", "country"], access: ["support"] },
edit: { fields: ["name", "country"], access: ["support"] },
import: { access: ["support"] },
```

They choose a file, say which column goes where, and see every change and every problem before anything is saved.

- **It gives no rights of its own.** Each row must be allowed by `create` or `edit`, in the person's own rows.
- **All or nothing.** Up to 5,000 rows are saved in one transaction. Rows with a problem can be left out and downloaded, to fix them.
- **Records are matched by a column you choose,** such as an email address, or by the whole key. An empty cell leaves a value as it is.
- **If one row needs approval, the whole file waits for it.** The approver sees every change.
- **A waiting file is stored encrypted** in the system database. It is deleted once someone decides, or after 30 days, when its request ends too.
- **Every record gets its own entry** in the audit log. Agents can't import.

## Saved views

Anyone can name the search, filters, sorting and columns they are looking at, with **Views** above the list. A saved view is in the menu under its list. People keep it to themselves or share it. It shows each person only what they may see anyway.

## Views in the database

A view can be read like a table, but not changed. It has no key of its own, so name what is different in every row, in one or more columns.

```ts
import { resource } from "unchained";

export const largeOrders = resource({
  label: "Large orders",
  table: "large_orders",
  primaryKey: "id",
  title: "number",
  columns: ["number", "total"],
  read: ["support"],
});
```

`bun run new` offers views that have a column called `id`. [More about views](tables.md#views).

## Several databases

Name them in `app.ts`, and say in the resource which one it is in. Without `db`, it is `main`.

<!-- in: app -->
```ts
databases: {
  main,
  // Lists, counts, charts and exports read from the copy. Changes never rely on it.
  billing: {
    primary: postgres("postgres://tools@billing.internal/billing"),
    replica: postgres("postgres://tools@billing-replica.internal/billing"),
  },
},
```

```ts
import { resource } from "unchained";

export const payments = resource({
  label: "Payments",
  db: "billing",
  table: "payments",
  title: "reference",
  columns: ["reference", "amount"],
  read: ["support"],
});
```

A copy can lag behind, so a list may show a change a moment later than the record itself.
