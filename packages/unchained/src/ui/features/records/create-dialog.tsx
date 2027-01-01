import { useState } from "react";
import { Switch, toast } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import type { ActionResult } from "../../lib/hooks.ts";
import { go } from "../../lib/router.ts";
import type { Resource } from "../../lib/types.ts";
import { recordPath } from "./cell.tsx";
import { startValues } from "./form.ts";
import { FormDialog } from "./form-dialog.tsx";
import { useForm } from "./use-form.ts";

/** Says that a request was sent, with the way to it. */
export const toastPending = (proposal: string) =>
  toast({
    title: "Sent for approval",
    description: "Nothing changes until someone else approves it.",
    action: { label: "View", run: () => go(`/requests?id=${proposal}`) },
  });

type Created = { status: "done"; record?: string } | (ActionResult & { status: "pending" });

export function CreateDialog({
  resource: r,
  create,
  given = {},
  onClose,
}: {
  resource: Resource;
  create: NonNullable<Resource["create"]>;
  /** What is filled in to start with, such as the record it is about. */
  given?: Record<string, string>;
  onClose: () => void;
}) {
  const [more, setMore] = useState(false);
  const initial = startValues(create.fields, given);
  const form = useForm<Created>({
    fields: create.fields,
    initial,
    mode: "create",
    send: (input, reason) => api(`r/${r.name}`, "POST", { input, reason }),
    onDone: (result) => {
      if (result.status === "pending") toastPending(result.proposal);
      else {
        const { record } = result;
        const name = (r.title && form.values[r.title]) || words(r.singular);
        toast({
          title: `${name} created`,
          tone: "good",
          ...(record
            ? { action: { label: "Open", run: () => go(recordPath(r.name, record)) } }
            : {}),
        });
      }
      if (!more) return onClose();
      // The reason is often the same for the next one, so it stays.
      form.restart(initial);
      const first = create.fields.find((f) => f.preset === undefined && !(f.name in given));
      setTimeout(() => document.getElementById(`f-${first?.name}`)?.focus());
    },
  });
  return (
    <FormDialog
      title={`New ${r.singular}`}
      description={create.description}
      form={form}
      titleField={r.title}
      submit={create.approval === "always" ? "Send for approval" : create.label}
      approval={create.approval}
      mfa={create.mfa}
      extra={<Switch checked={more} onChange={setMore} label="Create another" />}
      onClose={onClose}
    />
  );
}
