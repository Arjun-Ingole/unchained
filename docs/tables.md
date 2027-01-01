# Fit your tables

Unchained reads types, keys, enums, required columns and defaults from the database. These options of a `resource` say what a database doesn't know. `bun run new` and `unchained add` write the ones they can guess, and every mistake stops the app from starting.

```ts
import { cuid, now, resource } from "unchained";

export const orders = resource({
  label: "Orders",
  table: "Order",
  title: "number",
  columns: ["number", "status", "total", "currency", "tracking", "late", "margin"],
  read: ["support"],

  // Filled in by your app, not by the database
  defaults: { id: cuid, createdAt: now, status: "draft" },
  touch: { updatedAt: now },

  // Choices that only your code knows
  choices: { status: ["draft", "paid", "sent"], priority: { 0: "Low", 1: "High" } },

  display: {
    total: { label: "Order total", help: "With tax", format: { currency: "currency", cents: true } },
    tracking: { format: "url" },
  },

  computed: {
    margin: { type: "number", sql: "total - cost" },
    late: { type: "boolean", value: (order) => order.status === "paid" && !order.tracking },
  },
});
```

## Keys and times your app fills in

Prisma, Drizzle and Django often make keys and times in the app, so the database has no default.

- **`defaults`** apply when a record is added and nobody typed a value. Give a value, or a function that gets the moment of saving: `(at) => at.getTime()`.
- **`touch`** is set on every change and on new records, also when an action changes the record with its own SQL. It isn't a field in a form.
- `now`, `uuid`, `cuid` and `ulid` are ready to use. Check that keys are made the way your app makes them.

SQL in an endpoint, other than `update()`, sets neither.

## Choices

Enums are recognised, and so are checks that only list values: `CHECK (status IN ('open', 'closed'))`. For anything else, list them in `choices`. For numbers or codes, give what each stored value is called. Records that hold another value stay as they are and still show it.

### A status

Choices that say how something is going get a coloured circle: green for `active`, blue and filled for `paid`, yellow for `pending`, red for `failed`. They are recognised by their names. Others, such as roles, plans and categories, are plain text. Where the guess is wrong, say so:

<!-- in: orders -->
```ts
display: {
  status: { status: { waiting: ["open"], done: ["paid"], bad: ["refunded"] } },
},
```

The groups are `good`, `done`, `waiting` and `bad`. A value in none of them gets a grey circle. `status: false` takes the circles away.

## Lists

Postgres columns such as `text[]`, `integer[]` and lists of an enum can be edited, and filtered by an exact item. Other lists, such as `date[]`, are only shown. In other databases, lists are usually JSON, which is edited as JSON.

## Names and formats

Without `display`, labels are made from the names: `createdAt` and `created_at` are "Created", `open_reports_count` is "Open reports" and `sku` is "SKU". Set `label` for anything else. `help` appears with the field, in the record and to agents.

| `format` | Shows |
| --- | --- |
| `{ currency: "EUR" }` or `{ currency: "currency_column" }` | An amount with its currency. `cents: true` if the column counts in the smallest unit |
| `"percent"`, `"fraction"` | 12.5 as 12.5%, 0.125 as 12.5% |
| `"url"`, `"email"` | A link. Only `http`, `https` and email addresses become one |
| `"multiline"` | Line breaks, and a larger box to edit in |
| `"image"` | A small picture, or a link to it |

Dashboards show the plain number, so put the unit in the label of the widget.

**Pictures** are only loaded from servers the app names, because a picture tells its server who opened a record and when:

<!-- in: app -->
```ts
imageHosts: ["images.example.com"],
```

Each host is written in full, without wildcards, and only works over HTTPS. Any other address stays a link, and the browser refuses to load it.

## Computed columns

They can only be read. List them in `columns` like any other.

- **`sql`** is an expression over the table's columns. It can be sorted, searched, filtered and used as the title. If it uses columns of another table, write `b.id` for the record's own. Everyone who may read the list sees the result, whatever it was made from, unless you also name it in `sensitive`. It is calculated for every row that is searched or sorted, so give the table an index on the same expression if that gets slow.
- **`value`** is a function of the record. It gets the columns listed here, except the sensitive ones, and can't be sorted, searched or filtered by.

## Keys of several columns

These work, for tables that join two others. A record's key is then written as `5,12` in addresses and the audit log. The key can be typed when a record is added and not changed afterwards. Other resources can't link to such a record, because a link is one column; links from it work.

## Views

Views and materialised views can only be read. They have no key, so name what differs in every row: `primaryKey: "id"`, or several columns. Nobody checks that it does. If two rows share a key, opening either shows the same one.

To change what a view shows, make a resource for its table.
