# Actions and approvals

An action is a button on a record that runs your code. This one refunds an order, and asks a second person above an amount:

<!-- file: resources/orders.ts -->
```ts
import { action, AppError, resource } from "unchained";
import { z } from "zod";

export const orders = resource({
  label: "Orders",
  table: "orders",
  title: "number",
  columns: ["number", "customer_id", "status", "total", "placed_at"],
  links: { customer_id: "customers" },
  read: ["support", "lead"],
  actions: {
    refund: action({
      label: "Refund",
      description: "Record that this order was refunded, in full or in part.",
      access: ["support", "lead"],
      input: z.object({
        amount: z.string().regex(/^\d+(\.\d{1,2})?$/, "Enter an amount").describe("Amount"),
      }),
      approval: { by: ["lead"], when: ({ input }) => Number(input.amount) > 100 },
      available: (record) => record.status === "paid",
      run: async ({ record, input, requester, sql, update }) => {
        if (Number(input.amount) > Number(record.total)) {
          throw new AppError("invalid", "That is more than the customer paid.");
        }
        await update({ status: "refunded" });
        await sql`INSERT INTO refunds (order_id, amount, refunded_by)
                  VALUES (${record.id}, ${input.amount}, ${requester.email})`;
      },
    }),
  },
});
```

`zod` describes the form. Add it to your project with `bun add zod`.

The person fills in the form and a reason, and the action runs or becomes a request. The screen, the API and the audit log need no more code.

## What `run` gets

| Name | What it is |
| --- | --- |
| `record` | The record as it is now, locked until the action ends. Only the columns you listed |
| `input` | What the person filled in, already checked |
| `reason` | Why |
| `requester` | Who asked: `id`, `email`, `name`, `roles`. For an agent's request, its owner |
| `update()` | Changes this record. It can set any column of the table, listed or not |
| `insert(resource, values)` | Adds a record to another resource in the same database, and returns its key |
| `sql` | Runs SQL on the same database. Every `${value}` is sent as a parameter, never as text |
| `result`, `key` | For a [call to another service](service-calls.md): its answer, and the key that was sent |

Large and decimal numbers are text, so no digit is lost. Write `Number(record.total)` to compare them.

- **All or nothing.** Everything in `run` is one transaction. If it throws, nothing is saved, and the log says it failed.
- **Say what went wrong with `AppError`.** People see its message. For any other error they get a reference number, and the details go to the server's log.
- **Say what was done,** if you like: return `{ message: "…" }`, and a `link` with a `label` and a `url`. Both are kept in the log, so no secrets.
- **Add records with `insert()`, not `sql`,** if the table is a resource: `await insert("notes", { body: input.note, customer_id: record.id })`. The log can't see what `sql` adds. With `insert()`, the history of both records shows it, and the resource's [`defaults`](tables.md#keys-and-times-your-app-fills-in) apply.
- **Be quick.** Database servers stop a statement after 10 seconds, and the record stays locked while `run` works.

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `available` | always | Hides the action when it returns false for this record |
| `approval` | none | Makes it wait for someone else. See below |
| `input` | none | The form, as a `z.object` |
| `start` | empty | What the form starts with, made from the record |
| `links` | none | Fields of the form that pick a record of another resource |
| `bulk` | `false` | Also offers it for up to 100 selected records, each on its own |
| `danger` | `false` | Shows it in red |
| `mfa` | `false` | Needs two-factor sign-in, to run and to approve |
| `agents` | `"never"` | `"propose"` lets AI agents ask for it |
| `masked` | none | Fields of the form that are hidden in the audit log and in requests |
| `call` | none | Works in [another service](service-calls.md) before `run` |

`approval`, `bulk`, `mfa` and `agents` also work on `edit`; `create` takes them too, except `bulk`.

## The form

| In `input` | On screen |
| --- | --- |
| `z.string()` | Text, and a larger box if `.max()` is above 200 |
| `z.enum(["a", "b"])` | A list to choose from |
| `z.boolean()` | Yes or no |
| `z.number()` | A number |
| `z.iso.date()`, `z.iso.datetime({ offset: true })` | A date, or a date and time |

`.describe("Amount")` sets the label. A field with the name of a column in the resource's `links` lets people pick a record. For any other field, say where its records come from with `links` on the action. `start` fills in what the record has now:

<!-- in: subscriptions -->
```ts
actions: {
  move: action({
    label: "Move to another customer",
    description: "Hands this subscription over, with a number of seats.",
    access: ["support"],
    input: z.object({ to: z.string().describe("New owner"), seats: z.number().int().min(1) }),
    links: { to: "customers" },
    start: (subscription) => ({ seats: subscription.seats }),
    run: ({ input, update }) => update({ customer_id: input.to, seats: input.seats }),
  }),
},
```

- **Only records the person may see can be picked,** in their own rows. That is checked again when the action runs, and for agents too.
- **`start` gets what everyone sees of the record,** so no sensitive columns. People can change what it fills in, so check anything that matters in `run`.

## Approvals

Without `approval`, an action runs at once. Use approval for the few things a second person should really look at.

<!-- in: customers -->
```ts
actions: {
  suspend: action({
    label: "Suspend",
    description: "Stop this customer from signing in.",
    access: ["support"],
    approval: { by: ["lead"] }, // always; add `when` to limit it
    danger: true,
    available: (record) => record.status === "active",
    run: ({ update }) => update({ status: "suspended" }),
  }),
},
```

1. The person runs the action. It becomes a request and nothing changes yet.
2. Everyone who may approve it is notified and sees it under Requests, with the values before and after.
3. One of them approves it or turns it down with a reason. Only then does `run` start.

**Let `when` judge the total, not one step.** With a limit on `input.amount` alone, someone can give back 500 in five parts of 100. Keep the sum in a column and judge what it would become: `when: ({ record, input }) => Number(record.refunded) + Number(input.amount) > 100`. List that column in `columns`, because `when` only gets those. The [shop's refund](../examples/shop/refunds.ts) does this, and takes only whole cents. The refund at the top of this page needs no sum: `available` allows it once per order.

**Nobody can approve their own request,** not with the right role and not through an agent. So a team of one can't use approvals.

Before it runs, everything is checked again. If the record changed since the request, or the person lost their access, it stops and they have to ask again.

To be told outside the app, for example in Slack, add a [webhook](reference.md#webhooks).

## Calling another service

Sending the money back, sending an email, changing something in your own API: a database can't undo those. Don't do them in `run`. Give the action a `call`, which runs before it, outside any transaction:

- It is never done twice by accident, also if the server stops halfway.
- If no answer comes, people see that nobody knows whether it worked, and can safely try again.

[Actions that call another service](service-calls.md) has an example, and the [shop](../examples/shop/refunds.ts) a whole refund.

## The audit log

Each change is logged before it starts and after it ends: who, what, why, the values before and after, and who approved it. Attempts that were refused are there too. Every record shows its own history, with what each action was given and the records it added. Auditors see everything and can filter and export it.

Entries can't be changed or removed through the app or by ordinary SQL, and each is signed together with the one before it. "Verify" in the audit log finds entries that someone altered. To also notice when the newest ones were cut off, [keep checkpoints elsewhere](deploying.md#proof-that-the-audit-log-is-complete).
