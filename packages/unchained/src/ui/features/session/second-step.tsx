import { signOut } from "../../app/person-menu.tsx";
import { Button, Problem, Skeleton } from "../../components/index.ts";
import { ApiError, queryClient } from "../../lib/api.ts";
import { type MfaState, useMfaOnce } from "../account/use-mfa.ts";
import { useMfaSetup } from "../account/use-mfa-setup.tsx";
import { useVerify } from "../account/use-verify.tsx";
import { EntryPage } from "./entry-page.tsx";

/** Takes the place of the app after the first step of signing in, until the second is done. */
export function SecondStep({ error }: { error: Error }) {
  const mfa = useMfaOnce();
  if (mfa.data) {
    return mfa.data.enabled ? <Verify /> : <SetUp mfa={mfa.data} />;
  }
  // Sign-in is handled elsewhere, so the second step is too.
  if (mfa.error instanceof ApiError && mfa.error.status === 404) {
    return (
      <EntryPage title="Two-factor authentication needed" text={error.message}>
        <Button onClick={() => location.reload()}>Check again</Button>
      </EntryPage>
    );
  }
  if (mfa.error) return <Problem error={mfa.error} retry={() => mfa.refetch()} />;
  return (
    <EntryPage title="Two-factor authentication">
      <Skeleton className="h-9 w-full" />
    </EntryPage>
  );
}

const SignOut = () => (
  <p className="mt-6 border-t border-line pt-4 text-ink-3">
    Not you?{" "}
    <button type="button" onClick={signOut} className="rounded-sm text-ink-2 underline">
      Sign out
    </button>
  </p>
);

function Verify() {
  const { body, submit, text } = useVerify(() => queryClient.resetQueries());
  return (
    <EntryPage title="Enter your code" text={text}>
      {body}
      <Button {...submit} tone="primary" className="mt-4 !h-9 w-full">
        Continue
      </Button>
      <SignOut />
    </EntryPage>
  );
}

function SetUp({ mfa }: { mfa: MfaState }) {
  const step = useMfaSetup({ onDone: () => queryClient.resetQueries() });
  return (
    <EntryPage
      title={step.title}
      text={
        <>
          {mfa.required && step.name === "start" && (
            <p className="mb-2">Your role needs it before you can use this app.</p>
          )}
          {step.text}
        </>
      }
    >
      {step.body}
      <div className="mt-5 grid [&>button]:!h-9">{step.actions}</div>
      {step.name !== "codes" && <SignOut />}
    </EntryPage>
  );
}
