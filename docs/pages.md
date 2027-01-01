# Custom pages and endpoints

When a list and a record aren't enough, write your own page in React. Its server functions are called endpoints. Both use the same permissions, reasons and audit log as the rest.

The example is a page with trials that end soon and a button that extends them.

## The endpoints

<!-- file: trials.ts -->
```ts
import { type AnyEndpoint, endpoint, type PageDef } from "unchained";
import { z } from "zod";

const Trial = z.object({ id: z.string(), customer: z.string(), ends: z.string() });
export type Trial = z.infer<typeof Trial>;

export const endpoints: Record<string, AnyEndpoint> = {
  ending_trials: endpoint({
    label: "Trials that end soon",
    description: "Lists trials that end in the next 7 days.",
    access: ["support"],
    uses: ["subscriptions", "customers"],
    run: ({ sql }) => sql<Trial>`
      SELECT s.id::text, c.name AS customer, s.trial_ends_on::text AS ends
      FROM subscriptions s JOIN customers c ON c.id = s.customer_id
      WHERE s.trial_ends_on BETWEEN current_date AND current_date + 7
      ORDER BY s.trial_ends_on LIMIT 100`,
  }),

  extend_trial: endpoint({
    label: "Extend a trial",
    description: "Lets a trial run until a later day.",
    access: ["support"],
    uses: ["subscriptions"],
    input: z.object({ id: z.string(), until: z.iso.date() }),
    change: {},
    run: ({ input, update }) =>
      update("subscriptions", input.id, { trial_ends_on: input.until }),
  }),
};

export const pages: Record<string, PageDef> = {
  trials: {
    label: "Trials",
    read: ["support"],
    component: import.meta.resolve("./pages/trials.tsx"),
  },
};
```

- **Without `change`, an endpoint can only read.** The database itself refuses anything else.
- **With `change`, it needs a reason and is logged.** It can also have `danger`, `mfa` and `approval`. To work in another service, give it a [`call`](service-calls.md#custom-pages).
- **`uses`** names the resources it works with. Whoever calls it must be able to read all of them.
- **`update()`** changes a record of one of those resources, within the person's own rows. The record's history shows it.
- **`sql` is not limited by rows or sensitive columns.** Return only what everyone in `access` may see.

Add both to `app.ts`:

<!-- file: app.ts -->
```ts
import { type Db, defineApp, resource } from "unchained";
import { endpoints, pages } from "./trials.ts";

const customers = resource({
  label: "Customers",
  table: "customers",
  title: "name",
  columns: ["name", "email"],
  read: ["support"],
});
const subscriptions = resource({
  label: "Subscriptions",
  table: "subscriptions",
  title: "plan",
  columns: ["customer_id", "plan", "trial_ends_on"],
  links: { customer_id: "customers" },
  read: ["support"],
});

export const app = (main: Db) =>
  defineApp({
    name: "Shop tools",
    databases: { main },
    resources: { customers, subscriptions },
    endpoints,
    pages,
    admins: ["admin"],
    auditors: ["admin"],
  });
```

## The page

The file's default export is the page. It gets a header with its title and a place in the menu.

<!-- file: pages/trials.tsx -->
```tsx
import { useState } from "react";
import {
  Button,
  DateField,
  day,
  Dialog,
  Empty,
  FormError,
  PageBody,
  Problem,
  SkeletonRows,
  Table,
  TableHead,
  Td,
  TextareaField,
  Th,
  Tr,
  toast,
  useEndpoint,
  useEndpointAction,
} from "unchained/ui";
import type { Trial } from "../trials.ts";

export default function Trials() {
  const trials = useEndpoint<Trial[]>("ending_trials");
  const [chosen, setChosen] = useState<Trial | null>(null);

  if (trials.error) return <Problem error={trials.error} retry={() => trials.refetch()} />;
  if (!trials.data) return <SkeletonRows />;
  if (!trials.data.length) return <Empty title="No trials end this week" />;
  return (
    <PageBody>
      <Table label="Trials that end soon">
        <TableHead>
          <Th>Customer</Th>
          <Th>Ends</Th>
          <Th align="right">
            <span className="sr-only">Actions</span>
          </Th>
        </TableHead>
        <tbody>
          {trials.data.map((t) => (
            <Tr key={t.id}>
              <Td className="font-medium">{t.customer}</Td>
              <Td>{day.format(new Date(t.ends))}</Td>
              <Td align="right">
                <Button size="sm" onClick={() => setChosen(t)}>
                  Extend
                </Button>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {chosen && <Extend trial={chosen} onClose={() => setChosen(null)} />}
    </PageBody>
  );
}

function Extend({ trial, onClose }: { trial: Trial; onClose: () => void }) {
  const [until, setUntil] = useState(trial.ends);
  const [reason, setReason] = useState("");
  const extend = useEndpointAction("extend_trial");
  const save = () =>
    extend.mutate(
      { input: { id: trial.id, until }, reason },
      {
        onSuccess: () => {
          toast({ title: "Trial extended", tone: "good" });
          onClose();
        },
      },
    );
  return (
    <Dialog
      title={`Extend the trial of ${trial.customer}`}
      onClose={onClose}
      footer={
        <Button tone="primary" loading={extend.isPending} onClick={save}>
          Extend
        </Button>
      }
    >
      <div className="space-y-4">
        <DateField label="New last day" value={until} min={trial.ends} onChange={setUntil} />
        <TextareaField label="Reason" required value={reason} onChange={setReason} />
        <FormError error={extend.error} />
      </div>
    </Dialog>
  );
}
```

For your editor and `bun run typecheck`, add React's types: `bun add --dev @types/react`.

**Hooks** from `unchained/ui`:

| Hook | What it does |
| --- | --- |
| `useEndpoint`, `useEndpointAction` | Call an endpoint that reads, or one that changes something |
| `useRecords`, `useRecord` | Read a resource's list, or one record |
| `useAggregate` | Counts or adds up, like a [dashboard](dashboards.md) |
| `useAction` | Runs an action of a resource |
| `useWaiting`, `useDecision` | Requests that wait, such as what an agent suggests, and approving or rejecting one |
| `useMe`, `useResource` | Who is signed in, and what they may do |
| `useAddress` | Keeps a choice in the page's address, so links show the same thing |
| `useUnsaved` | Asks before someone leaves a half-filled form |

The components are the ones the app itself uses, so a page looks like the rest. The [interface guide](UI.md#components) lists them, and `/_components` shows them while developing. Style with the same [Tailwind names](UI.md#tokens).

A page is sent to the browser like the rest of the interface. **Keep secrets out of it.** Scripts, styles and requests to other sites are blocked.

## Showing what is waiting

A page about one record can show what was asked for it, and decide there. `useWaiting("posts", post.id)` gives the requests about that post that the person may see: their own, and those they may decide on. Each has `actionLabel`, `input`, `reason`, `requester`, `agent` if one asked, and:

- **`canDecide`** is false for what they can only watch, such as their own request.
- **`stale`** means the record changed since, so it can only be rejected.

`useDecision()` approves with `{ id, approve: true }`, or rejects with `{ id, approve: false, note }`. The note needs at least 8 characters, and the person who asked reads it. The [review page](../examples/moderation/pages/suggestion.tsx) of the moderation example does this with the suggestions of an agent.

## Changes that can wait for approval

If a change can wait, what it was based on may be different by the time someone approves it. So `approval` also needs `basis`: a query for the data the change relies on. If its result has changed, the request stops.

```ts
import { endpoint } from "unchained";
import { z } from "zod";

export const extendMany = endpoint({
  label: "Extend trials",
  description: "Lets several trials run until a later day.",
  access: ["support"],
  uses: ["subscriptions"],
  input: z.object({ ids: z.array(z.string()).min(1).max(50), until: z.iso.date() }),
  change: {
    approval: { by: ["lead"], when: ({ input }) => input.ids.length > 10 },
    basis: ({ input, sql }) => sql`
      SELECT id::text, trial_ends_on::text FROM subscriptions
      WHERE id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(input.ids)}::text::jsonb))
      ORDER BY id`,
  },
  run: async ({ input, update }) => {
    for (const id of input.ids) {
      await update("subscriptions", id, { trial_ends_on: input.until });
    }
  },
});
```

## Letting agents use an endpoint

- **To read:** set `agents: "read"` and describe the result in `output`, for example `output: z.array(Trial)`. Anything it doesn't list is left out, and a sensitive column's name in it stops the app from starting. A column you rename in SQL can't be recognised.
- **To ask for a change:** set `agents: "propose"` and `basis`. A person approves it, as always.
