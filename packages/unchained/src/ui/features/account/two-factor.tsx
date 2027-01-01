import { type ReactNode, useState } from "react";
import { Button, Dialog, Problem, Skeleton, Status, toast } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { count } from "../../lib/format.ts";
import { MfaSetupDialog, refreshAccount } from "./mfa-setup-dialog.tsx";
import { NewCodesDialog } from "./new-codes-dialog.tsx";
import { useCodeForm } from "./use-code-form.tsx";
import { type MfaState, useMfa } from "./use-mfa.ts";

const FEW = 3;

export function TwoFactor() {
  const q = useMfa();
  const [open, setOpen] = useState<"setup" | "replace" | "codes" | "off" | null>(null);
  const close = () => setOpen(null);
  return (
    <section aria-labelledby="two-factor">
      <div className="flex min-h-control items-center gap-3">
        <h2 id="two-factor" className="text-title font-semibold">
          Two-factor authentication
        </h2>
        {q.data && (
          <Status
            value={q.data.enabled ? "enabled" : "disabled"}
            label={q.data.enabled ? "On" : "Off"}
          />
        )}
      </div>
      {q.error ? (
        <Problem error={q.error} retry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="mt-3 h-3 w-72 max-w-full" />
      ) : q.data.enabled ? (
        <On mfa={q.data} open={setOpen} />
      ) : (
        <>
          <p className="mt-0.5 max-w-prose text-ink-2">
            Protects your account if someone else gets into your sign-in. You'll enter a code from
            an app on your phone as well. Some actions may need it.
          </p>
          <Button tone="primary" className="mt-3" onClick={() => setOpen("setup")}>
            Set up
          </Button>
        </>
      )}
      {(open === "setup" || open === "replace") && (
        <MfaSetupDialog replacing={open === "replace"} onClose={close} />
      )}
      {open === "codes" && <NewCodesDialog onClose={close} />}
      {open === "off" && <TurnOffDialog onClose={close} />}
    </section>
  );
}

const Setting = ({
  label,
  value,
  warn = false,
  children,
}: {
  label: string;
  value: string;
  warn?: boolean;
  children: ReactNode;
}) => (
  <li className="flex items-center gap-3 border-b border-line/60 py-3">
    <div className="min-w-0 flex-1 sm:flex sm:gap-3">
      <p className="font-medium sm:w-36">{label}</p>
      <p className={warn ? "text-warn" : "text-ink-2"}>{value}</p>
    </div>
    {children}
  </li>
);

const On = ({
  mfa,
  open,
}: {
  mfa: MfaState;
  open: (dialog: "replace" | "codes" | "off") => void;
}) => (
  <>
    <p className="mt-0.5 max-w-prose text-ink-2">
      Signing in needs a code from your authenticator app.
      {mfa.required && " Your role requires this, so it can't be turned off."}
    </p>
    <ul className="mt-3 border-t border-line">
      <Setting label="Authenticator app" value="In use">
        <Button onClick={() => open("replace")}>Change app</Button>
      </Setting>
      <Setting
        label="Recovery codes"
        value={mfa.recoveryCodesLeft ? `${count(mfa.recoveryCodesLeft, "code")} left` : "None left"}
        warn={mfa.recoveryCodesLeft <= FEW}
      >
        <Button onClick={() => open("codes")}>Make new codes</Button>
      </Setting>
    </ul>
    {!mfa.required && (
      <Button tone="plain-danger" className="mt-3" onClick={() => open("off")}>
        Turn off
      </Button>
    )}
  </>
);

function TurnOffDialog({ onClose }: { onClose: () => void }) {
  const form = useCodeForm({
    id: "turn-off-code",
    autoFocus: true,
    recovery: true,
    send: (code) => api("mfa/disable", "POST", { code }),
    onDone: () => {
      refreshAccount();
      onClose();
      toast({ title: "Two-factor authentication is off", tone: "good" });
    },
  });
  return (
    <Dialog
      size="sm"
      title="Turn off two-factor authentication?"
      description="Signing in will no longer ask for a code. Your recovery codes stop working, and your other sessions are signed out."
      onClose={onClose}
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button {...form.submit} tone="danger">
            Turn off
          </Button>
        </>
      }
    >
      {form.body}
    </Dialog>
  );
}
