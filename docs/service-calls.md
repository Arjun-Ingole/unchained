# Actions that call another service

Refund a payment, send an email again, cancel a subscription, call your own backend: work that happens somewhere a database transaction can't undo. Give the action a `call`, and Unchained makes sure it isn't done twice and that nobody is told something that isn't known.

## Example: refund an order

```ts
import { action, service } from "unchained";
import { z } from "zod";

const payments = service({
  name: "Payments",                                   // what people see in messages
  url: "https://api.payments.example/v1/",            // nothing outside this address is ever called
  headers: () => ({ Authorization: `Bearer ${process.env.PAYMENTS_KEY}` }),
  problem: (body) => body?.error?.message,            // the service's own words when it refuses
});

const refund = action({
  label: "Refund",
  description: "Sends the money back to the customer.",
  access: ["support"],
  approval: { by: ["manager"], when: ({ record }) => Number(record.total) > 500 },
  available: (order) => order.status === "paid",
  call: {
    retryHours: 24,                                   // how long the service remembers a key
    send: ({ record, key, signal }) =>
      payments("POST", "refunds", {
        body: { payment: record.payment_id, amount: record.total },
        answer: z.object({ id: z.string() }),         // everything else in the answer is dropped
        key,
        signal,
      }),
  },
  run: async ({ result, update }) => {
    await update({ status: "refunded", refund_id: result.id });
    return {
      message: `Refund ${result.id} is on its way`,
      link: { label: "Open the refund", url: `https://dashboard.payments.example/${result.id}` },
    };
  },
});
```

- **`call.send`** does the work in the other service. It runs outside any transaction, so a slow answer holds no locks.
- **`run`** saves the result, in a short transaction. Leave it out if there is nothing to save.
- **`call.check`** is optional. It runs just before the call, with a read-only `sql`. Throw an `AppError` to stop. What it returns reaches `send` as `checked`.
- **`call.seconds`** is how long to wait: 20 by default, 60 at most.

Write them in the order `input`, `call`, `run`, and inside `call` the order `check`, `send`. TypeScript then knows the types of `checked` and `result`.

An action without `call` works as before: one transaction, no extra steps. It can return a `message` and a `link` too.

## What happens

| Step | Where | If the server stops here |
| --- | --- | --- |
| 1. Check access again, take the record, log "started" | Unchained's database | Nothing was sent: **failed** |
| 2. Check the record's version, run `check` | Your database, reading only | Nothing was sent: **failed** |
| 3. Save what will be sent, encrypted, and check that nobody took over | Unchained's database | **unknown** |
| 4. `send`, with the key | The other service | **unknown** |
| 5. Save the answer, encrypted | Unchained's database | **unknown** |
| 6. `run` | Your database | Done there, **not saved here** |
| 7. Log the outcome, let go of the record | Unchained's database | Done there, **not saved here** |

Steps 1 and 2 are in this order on purpose. Someone who looked at the order before a refund can only take the record after that refund was saved, and then sees that it changed.

A server that stopped is noticed after about five minutes.

## Three outcomes

- **Done.** The person sees your message and link. The audit log has the message and what changed.
- **Failed.** It was certainly not done: the service refused, or there was no connection at all. They can simply do it again, which uses a new key.
- **Unknown.** It may have been done: no answer in time, a lost connection, an error on their side, an answer that makes no sense.

After an unknown outcome, **no other call can start for that record**, by anyone, on any server, also not through another resource that shows the same row. The record and the Requests page say so, and whoever started or approved it is notified. Someone who may run or approve the action can then:

- **Try again safely.** Sends exactly the same, with the same key, so a service that knows the key answers without doing it twice. Only offered within `retryHours`. A refusal this time proves nothing about the first try, so the outcome stays unknown.
- **Save the result,** if only step 6 failed. The service isn't called again.
- **Say "It was done" or "It wasn't done",** with how they know. This only ends the wait: nothing is saved on the record.

**Auditors and admins** see every such call. If they can't read the record, they get only its key, action and time. Seeing a call gives no right to settle it, because "It wasn't done" lets it be sent again. They can say how it ended, but never try again, once nobody else is left who could:

- the record was deleted, or the action or resource was removed from the definition;
- nobody active has a role that may run or approve it;
- the record is outside the rows of everyone who has such a role.

As soon as someone who may run it can see the record, it is up to them again.

Each of these is logged with the person's name, under the same operation as the first try. That operation is also the key, so the log can be compared with the other service's.

### What can still go wrong

**While you update several servers.** A server that still runs a version from before rows were held by name doesn't notice a call that started through another resource. Update all of them before people use two such resources. Calls it left open are recognised afterwards, unless their resource was renamed or removed meanwhile.

**A pause at the worst moment.** A server can be paused for minutes, for example while its machine is moved. Before sending, it asks once more whether the call is still its own, and that answer may be 30 seconds old at most. What remains is a pause in the instant after that, while the request is on its way out. It would have to last about five minutes, and someone would have to say "It wasn't done" before it ends. So check in the other service as late as you can, and prefer "Try again safely" where it is offered: the key covers this too.

## What you have to do

- **Change one thing per action.** If `send` does two things and the second is refused, the first was still done.
- **Use the key.** `service()` sends it as `Idempotency-Key`; set `keyHeader` if yours has another name. With another client, pass `key` yourself.
- **Leave out `retryHours` if the service ignores keys.** People then have to check by hand, because trying again could do it twice.
- **Throw an `AppError` from `send` only if it was certainly not done.** Anything else you throw counts as unknown. `service()` does this for you.
- **Let `run` happen twice without harm.** If the server stops between steps 6 and 7, saving is offered again. Updates are fine. For an `INSERT`, store `key` in a unique column.
- **Don't count on the record staying as it was.** Others can edit it during the call. `run` gets the record as it is by then, and its `update` applies on top.

- **List each database once.** Two resources over one table are recognised if they use the same connection, whatever their `primaryKey`. Two separate connections to one database are not. Without a primary key in the table, resources that call services must name its rows by the same columns, or the app doesn't start.

## Approvals, agents and many at once

- **Approvals:** nothing is sent until someone approves. The version and everyone's access are checked again at that moment. Trying again after an unknown outcome needs no second approval, because it is the same change. Doing it anew does.
- **Agents** only propose. They learn that a request is done, not what your message says.
- **Many at once:** each record has its own key and outcome, one after the other. At the first unknown outcome the rest isn't started, so one broken service doesn't leave a hundred records to look into. No more are started after 45 seconds either.

## Custom pages

An endpoint that changes something takes the same `call`. Without a record to hold on to, **the same input** can't be sent twice at once, or again while its outcome is unknown. Different input can, so look in `check` for what would clash. The page gets what `run` returns, never the service's answer by itself. `useEndpointAction` and `useAction` report an unknown outcome as an error with the code `unknown`.

## What is kept, and what isn't

- What is sent and what comes back is encrypted, and deleted once the outcome is known.
- The service's answer is never logged. What `run` writes to a sensitive column is masked as usual.
- `message`, `link` and the service's words from `problem` are kept in the audit log and with the request. **Never put a secret in them,** such as a new password.
- When another client throws an error, the server's log gets its kind and place but not its message. Those often hold the whole request with its access key.

## `service()`

A small `fetch` for `send`. You can use the provider's own client instead: then pass it `key` and `signal`, turn off its own retries if they make new keys, and turn its clear refusals into an `AppError`.

It only calls paths below `url`, follows no redirects, and refuses a path that a value in it would bend elsewhere or cut short with `?` or `#`. Still write `encodeURIComponent(id)` for values in a path, because a `/` in one is allowed. What comes after the `?` goes in `query: { limit: "1" }`. A `URLSearchParams` body is sent as a form.

| What happens | Counts as |
| --- | --- |
| 2xx that fits `answer` | done |
| 4xx, except 408 | failed |
| No connection possible | failed |
| 408, 5xx, a redirect, a lost connection, no answer in time, 2xx that doesn't fit `answer` | unknown |

## Later: resources without a table

Not built: a resource whose records live behind an API. The steps above would allow it. They hold a record by its name, not by a database lock, and only need something that reads a record, something that sends, and something that saves, which can be left out.

What is missing is the reading side. Lists, filters, row scopes, versions and approvals all build SQL from a table today. A resource over an API would need:

- its columns written down with types, since nothing can be read from a schema;
- `get` and `list` functions, with row scope checked on every record that comes back;
- a version made from the record, or better the service's own, sent along with the change (`If-Match`). Without that, a change by someone else between reading and sending goes unnoticed.
