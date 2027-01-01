import { useState } from "react";
import { api } from "../../lib/api.ts";
import type { ActionResult } from "../../lib/hooks.ts";
import type { Action, FullRecord, Resource } from "../../lib/types.ts";
import { toastDone, toastUnknown } from "../calls/reply.ts";
import { titleOf } from "./cell.tsx";
import { type Clash, ConflictNotice } from "./conflict.tsx";
import { toastPending } from "./create-dialog.tsx";
import { edited, rebase, startValues } from "./form.ts";
import { FormDialog } from "./form-dialog.tsx";
import { useForm } from "./use-form.ts";

/** Runs an action on one record. Editing is an action too. */
export function ActionDialog({
  resource: r,
  record: opened,
  action: a,
  onClose,
}: {
  resource: Resource;
  record: FullRecord;
  action: Action;
  onClose: () => void;
}) {
  // What the person is looking at. It only moves on once they have seen what changed.
  const [record, setRecord] = useState(opened);
  const [clash, setClash] = useState<Clash | null>(null);
  const editing = a.key === "edit";
  const path = `r/${r.name}/${encodeURIComponent(record.id)}`;
  const from = (x: FullRecord) =>
    editing
      ? startValues(a.fields, x.values, r.columns)
      : startValues(a.fields, x.actions.find((y) => y.key === a.key)?.start);
  const title = titleOf(r, record);

  /** Refused because the record is newer than ours? Then show that, and keep what was typed. */
  const compare = async () => {
    const now = await api<FullRecord>(path).catch(() => null);
    if (!now || now.version === record.version) return;
    const theirs = from(now);
    const both = edited(form.values, form.start).filter(
      (k) => theirs[k] !== form.start[k] && theirs[k] !== form.values[k],
    );
    const only = (values: Record<string, string>) =>
      Object.fromEntries(both.map((k) => [k, values[k] ?? ""]));
    const gone = !now.actions.some((x) => x.key === a.key);
    setClash({ before: record, now, mine: only(form.values), theirs: only(theirs), gone });
    setRecord(now);
    form.restart(theirs, rebase(form.values, form.start, theirs));
  };
  const form = useForm<ActionResult>({
    fields: a.fields,
    initial: from(opened),
    mode: editing ? "edit" : "run",
    send: (input, reason) =>
      api(`${path}/${a.key}`, "POST", { input, reason, version: record.version }),
    onDone: (result) => {
      onClose();
      if (result.status === "pending") toastPending(result.proposal);
      else {
        if (editing) toastDone(`${title} saved`, undefined, result);
        else toastDone(`${a.label}: done`, title, result);
      }
    },
    onRefused: (e) => {
      if (e.code === "conflict") void compare();
      if (e.code === "unknown") {
        // Sending this form again isn't the way on. The record now shows what is.
        onClose();
        toastUnknown(a.label, e.message);
      }
    },
  });

  const peer = !!record.actions.find((x) => x.key === a.key)?.needsApproval;
  const hidden = a.fields.filter((f) => r.columns.find((c) => c.name === f.name)?.sensitive);
  return (
    <FormDialog
      title={editing ? `Edit ${title}` : a.label}
      description={
        !editing && (
          <>
            <p className="font-medium text-ink">{title}</p>
            {a.description && <p>{a.description}</p>}
          </>
        )
      }
      form={form}
      titleField={r.title}
      submit={peer ? "Send for approval" : editing ? "Save changes" : a.label}
      danger={a.danger}
      blocked={!!clash?.gone || (editing && !form.changed.length)}
      approval={peer ? "always" : a.approval}
      mfa={a.mfa}
      links={record.links}
      hints={
        editing
          ? Object.fromEntries(hidden.map((f) => [f.name, "Hidden. Fill it in to replace it."]))
          : {}
      }
      onClose={onClose}
    >
      {clash && (
        <ConflictNotice
          resource={r}
          clash={clash}
          fields={a.fields}
          values={form.values}
          actionLabel={a.label}
          onPick={form.set}
        />
      )}
    </FormDialog>
  );
}
