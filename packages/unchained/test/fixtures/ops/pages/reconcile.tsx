import { useState } from "react";
import {
  Button,
  Dialog,
  digits,
  Empty,
  FormError,
  PageActions,
  PageBody,
  Problem,
  SkeletonRows,
  Table,
  TableHead,
  Td,
  TextareaField,
  TextField,
  Th,
  Toolbar,
  Tr,
  toast,
  useEndpoint,
  useEndpointAction,
  useUnsaved,
} from "unchained/ui";
import type { Unreconciled } from "../reconcile.ts";

const SHORTEST_REFERENCE = 4;

export default function Reconcile() {
  const invoices = useEndpoint<Unreconciled[]>("unreconciled_invoices");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);

  const entries = Object.entries(typed).flatMap(([invoice, text]) => {
    const reference = text.trim();
    return reference ? [{ invoice, reference }] : [];
  });
  const tooShort = new Set(
    entries.filter((e) => e.reference.length < SHORTEST_REFERENCE).map((e) => e.invoice),
  );
  // Asks before leaving the page with references that aren't saved.
  useUnsaved(entries.length > 0);

  if (invoices.error) return <Problem error={invoices.error} retry={() => invoices.refetch()} />;
  if (!invoices.data) return <SkeletonRows />;
  if (!invoices.data.length) {
    return <Empty title="Everything is reconciled">Every paid invoice has a bank reference.</Empty>;
  }
  return (
    <>
      <PageActions>
        <Button
          tone="primary"
          disabled={!entries.length}
          onClick={() => {
            // Points out mistakes now, not while someone is still typing.
            setChecked(true);
            setSaving(!tooShort.size);
          }}
        >
          Save {entries.length === 1 ? "1 reference" : `${entries.length || ""} references`}
        </Button>
      </PageActions>
      <Toolbar>
        {checked && tooShort.size ? (
          <p role="alert" className="text-bad">
            A bank reference has at least {SHORTEST_REFERENCE} characters.
          </p>
        ) : (
          <p className="text-ink-2">Paid, but without a bank reference.</p>
        )}
      </Toolbar>
      <PageBody>
        <Table label="Paid invoices without a bank reference">
          <TableHead>
            <Th>Invoice</Th>
            <Th className="max-sm:hidden">Vendor</Th>
            <Th align="right">Amount</Th>
            <Th>Bank reference</Th>
          </TableHead>
          <tbody>
            {invoices.data.map((i) => (
              <Tr key={i.id}>
                <Td className="font-medium">{i.number}</Td>
                <Td className="max-sm:hidden">{i.vendor}</Td>
                <Td align="right">
                  {digits(i.amount)} <span className="text-ink-3">{i.currency}</span>
                </Td>
                <Td className="w-2/5">
                  <TextField
                    aria-label={`Bank reference for ${i.number}`}
                    value={typed[i.number] ?? ""}
                    maxLength={60}
                    error={checked && tooShort.has(i.number) ? "Too short" : undefined}
                    onChange={(text) => setTyped({ ...typed, [i.number]: text })}
                  />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </PageBody>
      {saving && (
        <SaveDialog
          entries={entries}
          onSaved={() => {
            setTyped({});
            setChecked(false);
          }}
          onClose={() => setSaving(false)}
        />
      )}
    </>
  );
}

function SaveDialog({
  entries,
  onSaved,
  onClose,
}: {
  entries: { invoice: string; reference: string }[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const save = useEndpointAction<{ recorded: number }>("reconcile_invoices");
  const submit = () =>
    save.mutate(
      { input: { entries }, reason },
      {
        onSuccess: (answer) => {
          onSaved();
          onClose();
          toast(
            answer.status === "pending"
              ? { title: "Sent for approval", description: "A finance lead has to approve this." }
              : { title: "References saved", tone: "good" },
          );
        },
      },
    );
  return (
    <Dialog
      title={`Save ${entries.length === 1 ? "1 reference" : `${entries.length} references`}`}
      description={
        entries.length > 10 ? "More than 10 at once need approval by a finance lead." : undefined
      }
      onClose={onClose}
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="save" tone="primary" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="save"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextareaField
          label="Reason"
          hint="Kept in the audit log."
          required
          value={reason}
          onChange={setReason}
        />
        <FormError error={save.error} />
      </form>
    </Dialog>
  );
}
