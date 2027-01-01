import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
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

/** Rejecting needs a reason, because the person who asked will want to know what to change. */
export function RejectDialog({
  id,
  title,
  onClose,
  onRejected,
}: {
  id: string;
  title: string;
  onClose: () => void;
  onRejected: () => void;
}) {
  const [note, setNote] = useState("");
  const [short, setShort] = useState(false);
  const reject = useMutation({
    mutationFn: () => api(`requests/${id}/reject`, "POST", { note: note.trim() }),
    onSuccess: () => {
      onClose();
      toast({ title: "Rejected", description: title });
      onRejected();
    },
    onSettled: refresh,
  });
  const close = useUnsaved(note !== "" && !reject.isSuccess)(onClose);
  const submit = () => {
    const missing = note.trim().length < MIN_REASON;
    setShort(missing);
    if (missing) document.getElementById("f-note")?.focus();
    else if (!reject.isPending) reject.mutate();
  };
  return (
    <Dialog
      title="Reject this request"
      description={title}
      onClose={close}
      footer={
        <>
          <Button tone="ghost" onClick={close}>
            Cancel
          </Button>
          <Button tone="danger" loading={reject.isPending} onClick={submit}>
            Reject
          </Button>
        </>
      }
    >
      <SubmitKey run={submit} />
      <div className="space-y-4">
        <TextareaField
          id="f-note"
          label="Why?"
          hint="The person who asked will see this. It is also kept in the audit log."
          error={short ? `Write at least ${MIN_REASON} characters.` : undefined}
          value={note}
          onChange={(v) => {
            setNote(v);
            setShort(false);
          }}
          maxLength={2000}
        />
        <FormError error={reject.error} />
      </div>
    </Dialog>
  );
}

/** Inside the dialog, so that the shortcut belongs to it. */
function SubmitKey({ run }: { run: () => void }) {
  useCommands([{ label: "Reject", keys: "mod+Enter", run }]);
  return null;
}
