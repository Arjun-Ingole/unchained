import { Button, Dialog } from "../../components/index.ts";
import { queryClient } from "../../lib/api.ts";
import { useMfaSetup } from "./use-mfa-setup.tsx";

/** Everything that shows whether two-factor is on. */
export const refreshAccount = () => {
  for (const key of ["me", "mfa", "sessions"]) queryClient.invalidateQueries({ queryKey: [key] });
};

export function MfaSetupDialog({
  replacing = false,
  why,
  onClose,
}: {
  replacing?: boolean;
  /** What needs it, when the person didn't come here to set it up. */
  why?: string;
  /** Told whether two-factor is now on. */
  onClose: (on: boolean) => void;
}) {
  const done = () => {
    refreshAccount();
    onClose(true);
  };
  const step = useMfaSetup({ replacing, onDone: done });
  const close = async () => {
    if (!(await step.mayLeave())) return;
    if (step.name === "codes") done();
    else onClose(false);
  };
  return (
    <Dialog
      key={step.name}
      title={step.title}
      description={
        <>
          {why && step.name === "start" && `${why} `}
          {step.text}
        </>
      }
      onClose={close}
      footer={
        <>
          {step.name !== "codes" && (
            <Button tone="ghost" onClick={close}>
              Cancel
            </Button>
          )}
          {step.actions}
        </>
      }
    >
      {step.body}
    </Dialog>
  );
}
