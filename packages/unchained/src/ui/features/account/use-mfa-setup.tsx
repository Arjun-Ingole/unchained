import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { ask, Button, FormError, toast } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { QrCode } from "./qr-code.tsx";
import { LEAVE_CODES, RecoveryCodes } from "./recovery-codes.tsx";
import { useCodeForm } from "./use-code-form.tsx";

interface Key {
  secret: string;
  uri: string;
}
interface Step {
  /** In "codes" it is already on, so leaving then counts as done. */
  name: "start" | "scan" | "codes";
  title: string;
  text: ReactNode;
  body: ReactNode;
  actions: ReactNode;
  /** Call before closing. Asks first if the recovery codes weren't saved. */
  mayLeave: () => Promise<boolean>;
}

/** The steps of setting up two-factor, for a page or a dialog to lay out. */
export function useMfaSetup({
  replacing = false,
  onDone,
}: {
  /** Moving to another app, which needs a code from the one in use. */
  replacing?: boolean;
  onDone: () => void;
}): Step {
  const [key, setKey] = useState<Key | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const begin = useMutation({ mutationFn: () => api<Key>("mfa/setup", "POST"), onSuccess: setKey });
  const current = useCodeForm({
    id: "current-code",
    label: "Code from the app you use now",
    autoFocus: true,
    recovery: true,
    send: (code) => api<Key>("mfa/setup", "POST", { code }),
    onDone: setKey,
  });
  const confirm = useCodeForm({
    id: "confirm-code",
    label: "Code from your app",
    send: (code) => api<{ recoveryCodes: string[] }>("mfa/confirm", "POST", { code }),
    onDone: (r) => setCodes(r.recoveryCodes),
  });
  const mayLeave = async () => !codes || saved || ask(LEAVE_CODES);

  if (codes) {
    return {
      name: "codes",
      title: "Save your recovery codes",
      text: (
        <>
          Two-factor authentication is on, and your other sessions were signed out. If you lose your
          authenticator app, each of these codes lets you in once. They won't be shown again
          {replacing && ", and your earlier codes no longer work"}.
        </>
      ),
      body: <RecoveryCodes codes={codes} onSaved={() => setSaved(true)} />,
      actions: (
        <Button
          tone="primary"
          onClick={async () => {
            if (await mayLeave()) onDone();
          }}
        >
          Done
        </Button>
      ),
      mayLeave,
    };
  }
  if (key) {
    return {
      name: "scan",
      title: "Scan this code",
      text: "Scan it with your authenticator app, then enter the code the app shows.",
      body: (
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-3">
            <QrCode text={key.uri} label="QR code for your authenticator app" />
            <SetupKey secret={key.secret} />
          </div>
          {confirm.body}
        </div>
      ),
      actions: (
        <Button {...confirm.submit} tone="primary">
          Turn on
        </Button>
      ),
      mayLeave,
    };
  }
  return {
    name: "start",
    title: replacing ? "Change authenticator app" : "Set up two-factor authentication",
    text: replacing
      ? "Your current app keeps working until the new one is confirmed."
      : "You'll need an authenticator app, such as 1Password, Google Authenticator or Microsoft Authenticator. After this, signing in also asks for a code from that app.",
    body: replacing ? current.body : <FormError error={begin.error} />,
    actions: replacing ? (
      <Button {...current.submit} tone="primary">
        Continue
      </Button>
    ) : (
      <Button tone="primary" loading={begin.isPending} onClick={() => begin.mutate()}>
        Continue
      </Button>
    ),
    mayLeave,
  };
}

/** For apps on the same device, or without a camera. */
function SetupKey({ secret }: { secret: string }) {
  const [shown, setShown] = useState(false);
  if (!shown) {
    return (
      <Button tone="ghost" size="sm" onClick={() => setShown(true)}>
        Can't scan it?
      </Button>
    );
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      toast({ title: "Key copied", tone: "good" });
    } catch {
      toast({ title: "Couldn't copy", description: "Select the key instead.", tone: "bad" });
    }
  };
  return (
    <div className="w-full text-center">
      <p className="text-ink-3">Enter this key in your app. Treat it like a password.</p>
      <p className="mt-1 select-all text-balance break-words font-mono">
        {secret.match(/.{1,4}/g)?.join(" ")}
      </p>
      <Button size="sm" className="mt-2" onClick={copy}>
        Copy key
      </Button>
    </div>
  );
}
