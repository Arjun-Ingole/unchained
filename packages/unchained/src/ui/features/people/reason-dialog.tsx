import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import {
  Button,
  Dialog,
  FormError,
  TextareaField,
  toast,
  useUnsaved,
} from "../../components/index.ts";
import { queryClient } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";

const MIN_REASON = 8;
const FORM = "reason-form";

/** Sends the form with Mod+Enter, wherever the focus is in the dialog. */
function SubmitKey() {
  useCommands([
    {
      label: "Send",
      keys: "mod+Enter",
      run: () => (document.getElementById(FORM) as HTMLFormElement | null)?.requestSubmit(),
    },
  ]);
  return null;
}

/** A change to someone's access: what will happen, any fields, and why. */
export function ReasonDialog({
  title,
  text,
  confirm,
  danger = false,
  placeholder,
  hint = "Saved in the audit log.",
  done,
  send,
  onClose,
  children,
  ready = true,
  dirty = false,
}: {
  title: string;
  text?: ReactNode;
  /** What the button does, e.g. "Deactivate". */
  confirm: string;
  danger?: boolean;
  placeholder?: string;
  /** Who will see the reason. */
  hint?: string;
  /** Said once it worked. */
  done: string;
  send: (reason: string) => Promise<unknown>;
  onClose: () => void;
  children?: ReactNode;
  /** False while the other fields aren't filled in. */
  ready?: boolean;
  /** True when the other fields hold something to lose. */
  dirty?: boolean;
}) {
  const [reason, setReason] = useState("");
  const change = useMutation({
    mutationFn: () => send(reason),
    onSettled: () => queryClient.invalidateQueries(),
    onSuccess: () => {
      onClose();
      toast({ title: done, tone: "good" });
    },
  });
  const guard = useUnsaved((dirty || reason !== "") && !change.isSuccess);
  const complete = ready && reason.trim().length >= MIN_REASON;
  return (
    <Dialog
      title={title}
      description={text}
      onClose={guard(onClose)}
      footer={
        <>
          <Button tone="ghost" onClick={guard(onClose)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM}
            tone={danger ? "danger" : "primary"}
            disabled={!complete}
            loading={change.isPending}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <SubmitKey />
      <form
        id={FORM}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (complete && !change.isPending) change.mutate();
        }}
      >
        {children}
        <TextareaField
          label="Reason"
          hint={`${hint} At least ${MIN_REASON} characters.`}
          value={reason}
          onChange={setReason}
          required
          minLength={MIN_REASON}
          maxLength={2000}
          rows={2}
          placeholder={placeholder}
        />
        <FormError error={change.error} />
      </form>
    </Dialog>
  );
}
