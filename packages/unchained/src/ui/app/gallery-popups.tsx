import { Archive, Columns3, Copy, Ellipsis, FolderInput, Info, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  ask,
  Button,
  type Choice,
  Combobox,
  Dialog,
  FormError,
  IconButton,
  Menu,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuToggle,
  Popover,
  Select,
  Sheet,
  Submenu,
  TextField,
  Tooltip,
  toast,
  useUnsaved,
} from "../components/index.ts";
import { Example } from "./gallery.tsx";

const nothing = () => {};

function FormDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [currency, setCurrency] = useState("EUR");
  const guard = useUnsaved(name !== "");
  return (
    <Dialog
      title="Edit invoice"
      description="Type something, then try to close this."
      onClose={guard(onClose)}
      footer={
        <>
          <Button tone="ghost" onClick={guard(onClose)}>
            Cancel
          </Button>
          <Button tone="primary" onClick={onClose}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Number" value={name} onChange={setName} />
        <Combobox
          label="Vendor"
          value={vendor}
          onChange={setVendor}
          options={[
            { value: "1", label: "Northwind Paper" },
            { value: "2", label: "Halden Cloud" },
          ]}
        />
        <Select
          label="Currency"
          value={currency}
          onChange={setCurrency}
          options={["EUR", "USD", "GBP"].map((value) => ({ value, label: value }))}
        />
        <FormError error={new Error("This is where a failed save explains itself.")} />
      </div>
    </Dialog>
  );
}

export function PopupExamples() {
  const [open, setOpen] = useState<"dialog" | "sheet" | null>(null);
  const [filter, setFilter] = useState(false);
  const [email, setEmail] = useState(true);
  const close = () => setOpen(null);
  return (
    <>
      <Example name="Menu">
        <Menu trigger={<IconButton label="More" icon={Ellipsis} tone="plain" />}>
          <MenuItem icon={Pencil} keys="e" onSelect={nothing}>
            Edit
          </MenuItem>
          <MenuItem icon={Copy} onSelect={nothing}>
            Copy link
          </MenuItem>
          <Submenu label="Move to" icon={FolderInput}>
            <MenuItem onSelect={nothing}>Finance</MenuItem>
            <MenuItem onSelect={nothing}>Support</MenuItem>
          </Submenu>
          <MenuItem icon={Archive} disabled onSelect={nothing}>
            Archive
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={Trash2} danger onSelect={nothing}>
            Delete
          </MenuItem>
        </Menu>
        <Menu trigger={<Button icon={Columns3}>Columns</Button>}>
          <MenuGroup label="Shown">
            <MenuToggle checked disabled onChange={nothing}>
              Number
            </MenuToggle>
            <MenuToggle checked={email} onChange={setEmail}>
              Email
            </MenuToggle>
          </MenuGroup>
        </Menu>
      </Example>
      <Example name="Popover">
        <Popover
          title="Filter by amount"
          trigger={<Button>Amount</Button>}
          open={filter}
          onOpenChange={setFilter}
        >
          <div className="w-60 space-y-3 p-3">
            <TextField label="At least" value="" onChange={nothing} />
            <Button tone="primary" className="w-full" onClick={() => setFilter(false)}>
              Apply
            </Button>
          </div>
        </Popover>
      </Example>
      <Example name="Tooltip">
        <Tooltip label="Opens the record" keys="mod+Enter">
          <Button icon={Info}>Point at me</Button>
        </Tooltip>
      </Example>
      <Example name="Dialogs">
        <Button onClick={() => setOpen("dialog")}>Dialog with a form</Button>
        <Button onClick={() => setOpen("sheet")}>Sheet</Button>
        <Button
          tone="plain-danger"
          onClick={async () => {
            const ok = await ask({
              title: "Revoke access?",
              text: "The agent stops working at once.",
              confirm: "Revoke access",
              danger: true,
            });
            toast({ title: ok ? "Access revoked" : "Nothing changed", tone: "good" });
          }}
        >
          Question
        </Button>
      </Example>
      <Example name="Toasts">
        <Button onClick={() => toast({ title: "INV-2060 saved", tone: "good" })}>Good</Button>
        <Button
          onClick={() =>
            toast({
              title: "Sent for approval",
              description: "Nothing changes until someone else approves it.",
              action: { label: "View", run: nothing },
            })
          }
        >
          With an action
        </Button>
        <Button
          onClick={() =>
            toast({
              title: "Couldn't revoke access",
              description: "Check your connection and try again.",
              tone: "bad",
            })
          }
        >
          Bad
        </Button>
      </Example>
      {open === "dialog" && <FormDialog onClose={close} />}
      {open === "sheet" && (
        <Sheet
          title="Halden Cloud"
          description="Vendor"
          onClose={close}
          footer={<Button onClick={close}>Done</Button>}
        >
          <p className="text-ink-2">Details that go with the page behind it.</p>
        </Sheet>
      )}
    </>
  );
}
