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
| Wim, warehouse | See and ship the orders that are paid, and those shipped in the last month |

## Two minutes

1. Sign in as **Bo**. The dashboard shows which orders have waited longest.
2. Open the first one and **mark it as shipped**. The button for changing the address is gone now.
3. Find a delivered order of more than $200 and **refund** all of it. That waits for a manager. A smaller part, such as 20, goes through at once.
4. Switch to **Carmen**, open **Requests** and approve it.
5. In **Products**, choose a category with **Filter**, tick a few and change their price together. Or **import** a spreadsheet with the columns `sku` and `price`.

## Refunds go through a fake payment service

`main.ts` starts [a fake one](fake-payments.ts) on your computer. **No money moves.** In your own app, leave that file out and give `service()` your provider's address and key. The refund itself stays the same.

Refund exactly **4.04** to see what happens when an answer gets lost. Nobody knows then whether it worked, so the order takes no second refund until someone settles the first. Choose **Try again safely**: it uses the same key, so the customer is paid once. [Actions that call another service](../../docs/service-calls.md) explains the steps.

## Where to look

| File | Shows |
| --- | --- |
| [refunds.ts](refunds.ts) | An action that calls another service, with a check, a limit and an approval |
| [orders.ts](orders.ts) | Actions that only exist in some states of an order, and orders that only some people see |
| [products.ts](products.ts) | Creating, editing many at once, importing prices, hiding, and keeping a list of stock changes |
| [main.ts](main.ts) | Connecting the database and the payment service |
| [dashboard.ts](dashboard.ts) | Numbers, charts and short lists |
| [app.ts](app.ts) | Everything put together, and the people for development |
| [shop.test.ts](shop.test.ts) | Testing who can do what |

Delete `.data` to start over. `sample-data.ts` only makes up the database.
