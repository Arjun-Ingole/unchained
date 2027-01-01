import { Archive, Plus, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Checkbox,
  type Choice,
  Combobox,
  DateField,
  IconButton,
  NumberField,
  Segmented,
  Select,
  Status,
  Switch,
  TextareaField,
  TextField,
} from "../components/index.ts";
import { Example } from "./gallery.tsx";

const COMPANIES: Choice[] = [
  { value: "1", label: "Northwind Paper", detail: "billing@northwind-paper.test" },
  { value: "2", label: "Halden Cloud", detail: "billing@halden-cloud.test" },
  { value: "3", label: "Kestrel Legal", detail: "billing@kestrel-legal.test" },
  { value: "4", label: "Mori Design Studio", detail: "billing@mori-design-studio.test" },
];
/** Stands in for a server: slow, and it fails when asked to. */
const search = async (text: string) => {
  await new Promise((r) => setTimeout(r, 500));
  if (text === "fail") throw new Error("The list couldn't be loaded.");
  return COMPANIES.filter((c) => c.label.toLowerCase().includes(text.toLowerCase()));
};

export function ControlExamples() {
  const [text, setText] = useState("");
  const [amount, setAmount] = useState("1234.50");
  const [date, setDate] = useState("2027-01-04");
  const [status, setStatus] = useState<string | null>("open");
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [remote, setRemote] = useState<Choice | null>(COMPANIES[1] ?? null);
  const [on, setOn] = useState(true);
  const [view, setView] = useState("list");
  return (
    <>
      <Example name="Buttons">
        <Button>Plain</Button>
        <Button tone="primary">Primary</Button>
        <Button tone="ghost">Ghost</Button>
        <Button tone="danger">Danger</Button>
        <Button tone="plain-danger">Opens danger</Button>
        <Button icon={Plus}>With icon</Button>
        <Button keys="e">Edit</Button>
      </Example>
      <Example name="States">
        <Button disabled>Disabled</Button>
        <Button tone="primary" disabled>
          Disabled
        </Button>
        <Button loading>Saving</Button>
        <Button tone="primary" loading>
          Save changes
        </Button>
        <Button size="sm">Small</Button>
        <Button size="sm" tone="primary">
          Small
        </Button>
      </Example>
      <Example name="Icon buttons">
        <IconButton label="Settings" icon={Settings2} />
        <IconButton label="Archive" icon={Archive} keys="shift+a" tone="plain" />
        <IconButton label="Delete" icon={Trash2} size="sm" />
        <IconButton label="Deleting" icon={Trash2} loading />
        <IconButton label="Can't delete" icon={Trash2} disabled />
      </Example>
      <Example name="Text">
        <div className="grid w-full gap-4 sm:grid-cols-2">
          <TextField
            label="Name"
            value={text}
            onChange={setText}
            placeholder="Northwind Paper"
            hint="Shown on every invoice."
          />
          <TextField
            label="Email"
            value="billing@northwind"
            onChange={() => {}}
            error="Add the part after the dot, such as .com"
          />
          <TextField label="Note" required={false} value="" onChange={() => {}} />
          <TextField label="Disabled" disabled value="Can't be changed" onChange={() => {}} />
          <NumberField label="Amount" value={amount} onChange={setAmount} />
          <DateField label="Due date" value={date} onChange={setDate} />
          <TextareaField
            className="sm:col-span-2"
            label="Reason"
            value={text}
            onChange={setText}
            hint="Saved in the audit log."
          />
        </div>
      </Example>
      <Example name="Choosing">
        <div className="grid w-full gap-4 sm:grid-cols-2">
          <Select
            label="Status"
            value={status}
            onChange={setStatus}
            clearable
            placeholder="Any status"
            options={["open", "on_hold", "paid"].map((value) => ({
              value,
              label: { open: "Open", on_hold: "On hold", paid: "Paid" }[value] ?? value,
              icon: <Status value={value} label="" />,
            }))}
          />
          <Combobox
            label="Vendor"
            value={vendor}
            onChange={setVendor}
            options={COMPANIES}
            placeholder="Choose a vendor"
          />
          <Combobox
            label="Vendor, from the server"
            value={remote}
            onChange={setRemote}
            load={search}
            hint="Type “fail” to see an error."
          />
          <Select
            label="With an error"
            value={null}
            onChange={() => {}}
            error="Choose a currency"
            options={[{ value: "EUR", label: "EUR" }]}
          />
        </div>
      </Example>
      <Example name="On and off">
        <div className="space-y-3">
          <Checkbox label="Invoices" checked={on} onChange={setOn} />
          <Checkbox label="Some selected" checked={false} indeterminate onChange={() => {}} />
          <Checkbox
            label="Can propose changes"
            hint="A person approves each one."
            checked={!on}
            onChange={(v) => setOn(!v)}
          />
          <Checkbox label="Disabled" disabled checked onChange={() => {}} />
          <Switch label="Email me" hint="Once a day at most." checked={on} onChange={setOn} />
          <Switch label="Off" checked={!on} onChange={(v) => setOn(!v)} />
        </div>
      </Example>
      <Example name="Segmented">
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: "list", label: "List" },
            { value: "board", label: "Board", count: 4 },
            { value: "calendar", label: "Calendar" },
          ]}
        />
      </Example>
    </>
  );
}
