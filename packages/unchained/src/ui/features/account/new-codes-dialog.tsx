import { useState } from "react";
import { ask, Button, Dialog } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { refreshAccount } from "./mfa-setup-dialog.tsx";
import { LEAVE_CODES, RecoveryCodes } from "./recovery-codes.tsx";
import { useCodeForm } from "./use-code-form.tsx";

/** Replaces all recovery codes, after a fresh code. */
export function NewCodesDialog({ onClose }: { onClose: () => void }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const form = useCodeForm({
    id: "new-codes-code",
    autoFocus: true,
    recovery: true,
    send: (code) => api<{ recoveryCodes: string[] }>("mfa/recovery-codes", "POST", { code }),
    onDone: (r) => {
      refreshAccount();
      setCodes(r.recoveryCodes);
    },
  });
  const close = async () => {
    if (!codes || saved || (await ask(LEAVE_CODES))) onClose();
  };
  if (codes) {
    return (
      <Dialog
        key="codes"
        title="Save your new recovery codes"
        description="Your earlier codes no longer work. Each of these lets you in once if you lose your authenticator app. They won't be shown again."
        onClose={close}
        footer={
          <Button tone="primary" onClick={close}>
            Done
          </Button>
        }
      >
        <RecoveryCodes codes={codes} onSaved={() => setSaved(true)} />
      </Dialog>
    );
  }
  return (
    <Dialog
      size="sm"
      title="Make new recovery codes"
      description="The codes you have now stop working as soon as you continue."
      onClose={onClose}
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button {...form.submit} tone="primary">
            Make new codes
          </Button>
        </>
      }
    >
      {form.body}
    </Dialog>
  );
}
