import { useSyncExternalStore } from "react";
import { Button, Dialog, FormError, Skeleton } from "../../components/index.ts";
import { onMfaRequired, queryClient } from "../../lib/api.ts";
import type { Me } from "../../lib/types.ts";
import { MfaSetupDialog } from "../account/mfa-setup-dialog.tsx";
import { useMfaOnce } from "../account/use-mfa.ts";
import { useVerify } from "../account/use-verify.tsx";

let waiting: ((confirmed: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const show = (next: typeof waiting) => {
  waiting = next;
  for (const l of listeners) l();
};
const finish = (confirmed: boolean) => {
  waiting?.(confirmed);
  show(null);
};

onMfaRequired(async () => {
  const me = queryClient.getQueryData<Me>(["me"]);
  // Before the app is open, the whole page asks instead. And a sign-in handled elsewhere can't
  // be confirmed here, so the server's message is shown.
  if (!me?.mfa.managedHere) return false;
  return new Promise<boolean>((resolve) => show(resolve));
});

/** Asks for a code when something needs two-factor, then lets it continue. Mounted in main.tsx. */
export function StepUp() {
  const open = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => waiting !== null,
  );
  return open ? <Confirm /> : null;
}

function Confirm() {
  const mfa = useMfaOnce();
  if (mfa.data?.enabled) return <EnterCode />;
  if (mfa.data) {
    return (
      <MfaSetupDialog
        why="This needs two-factor authentication, which you haven't set up yet."
        onClose={finish}
      />
    );
  }
  return (
    <Dialog size="sm" title="Two-factor authentication" onClose={() => finish(false)}>
      {mfa.error ? <FormError error={mfa.error} /> : <Skeleton className="h-9 w-full" />}
    </Dialog>
  );
}

function EnterCode() {
  const { body, submit, text } = useVerify(() => {
    for (const key of ["me", "mfa", "sessions"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
    finish(true);
  });
  return (
    <Dialog
      size="sm"
      title="Confirm it's you"
      description={<>This needs two-factor authentication. {text}</>}
      onClose={() => finish(false)}
      footer={
        <>
          <Button tone="ghost" onClick={() => finish(false)}>
            Cancel
          </Button>
          <Button {...submit} tone="primary">
            Continue
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
