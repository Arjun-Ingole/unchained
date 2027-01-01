import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { UnsettledCall } from "../../../core/unsettled.ts";
import {
  Button,
  Dialog,
  FormError,
  TextareaField,
  toast,
  useUnsaved,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";
import { MIN_REASON } from "../records/form.ts";
import { refresh } from "../records/use-form.ts";

/** Asks how someone knows what happened in the other service. */
export function SettleDialog({
  call,
  done,
  onClose,
}: {
  call: UnsettledCall;
  done: boolean;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [short, setShort] = useState(false);
  const title = done ? "It was done" : "It wasn't done";
  const settle = useMutation({
    mutationFn: () => api(`calls/${call.id}/settle`, "POST", { done, reason: reason.trim() }),
    onSuccess: () => {
      onClose();
      toast({ title: `${call.actionLabel}: noted`, description: title });
    },
    onSettled: refresh,
  });
  const close = useUnsaved(reason !== "" && !settle.isSuccess)(onClose);
  const submit = () => {
    const missing = reason.trim().length < MIN_REASON;
    setShort(missing);
    if (missing) document.getElementById("f-settle")?.focus();
    else if (!settle.isPending) settle.mutate();
  };
  return (
    <Dialog
      title={title}
      description={
        done
          ? "Nothing is saved on the record. If it has to change too, edit it yourself afterwards."
          : "Check in the other service first. After this, it can be done again."
      }
      onClose={close}
      footer={
        <>
          <Button tone="ghost" onClick={close}>
            Cancel
          </Button>
          <Button tone="primary" loading={settle.isPending} onClick={submit}>
            {title}
          </Button>
        </>
      }
    >
      <SubmitKey label={title} run={submit} />
      <div className="space-y-4">
        <TextareaField
          id="f-settle"
          label="How do you know?"
          hint="Kept in the audit log."
          error={short ? `Write at least ${MIN_REASON} characters.` : undefined}
          value={reason}
          onChange={(v) => {
            setReason(v);
            setShort(false);
          }}
          maxLength={2000}
        />
        <FormError error={settle.error} />
      </div>
    </Dialog>
  );
}

/** Inside the dialog, so that the shortcut belongs to it. */
function SubmitKey({ label, run }: { label: string; run: () => void }) {
  useCommands([{ label, keys: "mod+Enter", run }]);
  return null;
}
