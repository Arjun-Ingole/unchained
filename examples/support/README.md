# Customer support

What a support team for a software product needs every day: find a customer, see what belongs to them, and fix it. The made-up database has 520 workspaces with about 2,000 people, in embedded Postgres, so there is nothing to install.

```sh
bun install
bun dev    # http://localhost:3000
```

## Who you can be

| Person | Can |
| --- | --- |
| Mina, support | Look up and correct customers, extend trials, change plans, turn on features, give credit |
| Jonas, lead | Also see phone numbers, approve larger credits, download invoices and read the audit log |
| Ada, admin | The same as Mina, and manage who has which role |

## Two minutes

1. Sign in as **Mina**. The dashboard shows who needs a hand.
2. Open **Customers** and search for `noor.laurent@`. Open the record, press `e` and correct the address.
3. Follow the link to the workspace. **Turn on a feature** for just this one.
4. **Give credit** of 50: it is there at once. Then 250: this one waits.
5. Switch to **Jonas** in the menu at the bottom, open **Requests** and approve it. It is on the workspace now, and both of you are in the audit log.

Delete `.data` to start over. If you come back after some weeks, do that too: the dates count back from the day it was made.

## Where to look

| File | Shows |
| --- | --- |
| [customers.ts](customers.ts) | A table with search, links, a hidden column and a few actions |
| [workspaces.ts](workspaces.ts) | An action that needs approval only above a limit, and one for many records at once |
| [billing.ts](billing.ts) | Actions that check their input and compute what they save |
| [dashboard.ts](dashboard.ts) | Numbers, charts and short lists |
| [app.ts](app.ts) | Everything put together, and the people for development |
| [support.test.ts](support.test.ts) | Testing who can do what |

`main.ts` starts it. `sample-data.ts` only makes up the database; you won't need it for your own.
