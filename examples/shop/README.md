# Online shop

What the people behind an online shop do all day: ship orders, give refunds, keep prices and stock right. The made-up database has 3,000 orders, in embedded Postgres, so there is nothing to install.

```sh
bun install
bun examples/shop/main.ts    # http://localhost:3000
```

## Who you can be

| Person | Can |
| --- | --- |
| Bo, staff | Ship and refund orders, correct addresses, add products, adjust stock |
| Carmen, manager | Also approve larger refunds, change prices, publish and hide products, and read the audit log |
| Ivo, admin | The same as Bo, and manage who has which role |

## Two minutes

1. Sign in as **Bo**. The dashboard shows which orders have waited longest.
2. Open the first one and **mark it as shipped**. The button for changing the address is gone now.
3. Find a delivered order of more than $200 and **refund** all of it. That waits for a manager.
4. Switch to **Carmen**, open **Requests** and approve it.
5. In **Products**, choose a category with **Filter**, tick a few and change their price together.

## Refunds and your payment provider

The refund here only changes the database: it is saved as pending, for the part of your shop that talks to your payment provider to send. [refunds.ts](refunds.ts) explains why the provider isn't called in the middle of it.

## Where to look

| File | Shows |
| --- | --- |
| [refunds.ts](refunds.ts) | An action with a check, a limit and an approval, in a file of its own |
| [orders.ts](orders.ts) | Actions that only exist in some states of an order |
| [products.ts](products.ts) | Creating, editing many at once, hiding, and keeping a list of stock changes |
| [dashboard.ts](dashboard.ts) | Numbers, charts and short lists |
| [app.ts](app.ts) | Everything put together, and the people for development |
| [shop.test.ts](shop.test.ts) | Testing who can do what |

Delete `.data` to start over. `main.ts` starts the app and `sample-data.ts` only makes up the database.
