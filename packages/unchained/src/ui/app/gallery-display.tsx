import { Inbox } from "lucide-react";
import { useState } from "react";
import {
  Actor,
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Changes,
  Chip,
  ChoiceLabel,
  type Direction,
  Empty,
  Kbd,
  Problem,
  SelectAllTh,
  SelectTd,
  Skeleton,
  Status,
  Table,
  TableHead,
  Tabs,
  Td,
  Th,
  Tr,
  useSelection,
  When,
} from "../components/index.ts";
import { ApiError } from "../lib/api.ts";
import { digits } from "../lib/format.ts";
import { Example } from "./gallery.tsx";

const ROWS = [
  { id: "1", number: "INV-2001", status: "open", amount: "124.19" },
  { id: "2", number: "INV-2002", status: "on_hold", amount: "20403.38" },
  { id: "3", number: "INV-2003", status: "paid", amount: "1282.57" },
  { id: "4", number: "INV-2004", status: "failed", amount: "361.76" },
];
const STATES = ["open", "pending", "paid", "failed", "inactive"];
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

function TableExample() {
  const [dir, setDir] = useState<Direction>("asc");
  const rows = dir === "asc" ? ROWS : ROWS.toReversed();
  const selection = useSelection(rows.map((r) => r.id));
  return (
    <div className="max-h-44 w-full overflow-auto rounded-lg border border-line">
      <Table label="Invoices">
        <TableHead>
          <SelectAllTh selection={selection} total={rows.length} />
          <Th sorted={dir} onSort={setDir}>
            Number
          </Th>
          <Th onSort={() => {}}>Status</Th>
          <Th align="right" onSort={() => {}}>
            Amount
          </Th>
        </TableHead>
        <tbody>
          {rows.map((r, i) => (
            <Tr key={r.id} cursor={i === 1} selected={selection.selected.has(r.id)}>
              <SelectTd selection={selection} id={r.id} label={r.number} />
              <Td className="font-medium">{r.number}</Td>
              <Td>
                <Status value={r.status} />
              </Td>
              <Td align="right">{digits(r.amount)}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

export function DisplayExamples() {
  const [tab, setTab] = useState("details");
  const [chips, setChips] = useState(["open", "EUR"]);
  return (
    <>
      <Example name="Status">
        {STATES.map((s) => (
          <Status key={s} value={s} />
        ))}
        <ChoiceLabel of={{}} value="team_plan" />
      </Example>
      <Example name="Badges">
        <Badge>12</Badge>
        <Badge tone="accent">New</Badge>
        <Badge tone="good">Active</Badge>
        <Badge tone="warn">Expires soon</Badge>
        <Badge tone="bad">Revoked</Badge>
      </Example>
      <Example name="Chips">
        {chips.map((c) => (
          <Chip
            key={c}
            label={c === "open" ? "Status" : "Currency"}
            value={c === "open" ? "Open" : c}
            onClick={() => {}}
            onRemove={() => setChips(chips.filter((x) => x !== c))}
          />
        ))}
        <Chip value="Not removable" />
      </Example>
      <Example name="People">
        <Avatar name="Priya Nair" size="lg" />
        <Avatar name="Lena Fischer" />
        <Avatar name="Sam" size="sm" />
        <Actor actor={{ kind: "human", name: "Priya Nair" }} />
        <Actor actor={{ kind: "agent", name: "Claude", owner: "Priya Nair" }} />
      </Example>
      <Example name="Keys">
        <Kbd keys="e" />
        <Kbd keys="mod+k" />
        <Kbd keys="shift+ArrowDown" />
        <Kbd keys="g r" />
      </Example>
      <Example name="Time">
        {[0, 5, 180, 2880, 600_000].map((m) => (
          <When key={m} at={minutesAgo(m)} />
        ))}
      </Example>
      <Example name="Breadcrumb">
        <Breadcrumb
          items={[
            { label: "Invoices", to: "/r/invoices" },
            { label: "INV-2060", to: "/r/invoices/3" },
            { label: "History" },
          ]}
        />
      </Example>
      <Example name="Tabs">
        <div className="w-full">
          <Tabs
            label="Record"
            value={tab}
            onChange={setTab}
            options={[
              { value: "details", label: "Details" },
              { value: "payments", label: "Payments", count: 3 },
              { value: "activity", label: "Activity" },
            ]}
          >
            <p className="pt-3 text-ink-2">The {tab} go here.</p>
          </Tabs>
        </div>
      </Example>
      <Example name="Changes">
        <Changes
          changes={{ status: { from: "open", to: "paid" }, hold_note: { from: "Check", to: null } }}
        />
      </Example>
      <Example name="Table">
        <TableExample />
      </Example>
      <Example name="Loading">
        <div className="w-full space-y-3">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3 w-72" />
        </div>
      </Example>
      <Example name="Nothing here">
        <Empty icon={Inbox} title="Nothing is waiting" action={<Button>Invite someone</Button>}>
          Changes that need approval appear here.
        </Empty>
      </Example>
      <Example name="Problems">
        <Problem error={new ApiError("Check your connection and try again.", 0)} retry={() => {}} />
        <Problem error={new ApiError("Something went wrong (reference 1a2b3c4d).", 500)} />
      </Example>
    </>
  );
}
