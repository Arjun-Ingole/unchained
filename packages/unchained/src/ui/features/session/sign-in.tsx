import { useState } from "react";
import { Button, FormError, Problem, Skeleton } from "../../components/index.ts";
import { DevPicker } from "./dev-picker.tsx";
import { EntryPage } from "./entry-page.tsx";
import { returnAddress, signInProblem } from "./return-address.ts";
import { type SignInInfo, useSignInInfo } from "./use-sign-in-info.ts";

/** Takes the place of the app while nobody is signed in. */
export function SignIn() {
  const info = useSignInInfo();
  if (info.error) return <Problem error={info.error} retry={() => info.refetch()} />;
  if (!info.data) {
    return (
      <EntryPage title="Sign in">
        <Skeleton className="h-9 w-full" />
      </EntryPage>
    );
  }
  if (info.data.mode === "dev") return <DevPicker />;
  if (info.data.mode === "custom") {
    return (
      <EntryPage
        title="Sign in"
        text="This app uses your company's own sign-in. Sign in there first, then come back. If you already have, your account may not have access; ask an admin to add you."
      >
        <Button onClick={() => location.reload()}>Check again</Button>
      </EntryPage>
    );
  }
  return <WithProvider info={info.data} />;
}

function WithProvider({ info }: { info: SignInInfo }) {
  const [leaving, setLeaving] = useState(false);
  const problem = signInProblem(location.search);
  const start = () => {
    setLeaving(true);
    location.assign(`/auth/start?to=${encodeURIComponent(returnAddress(location))}`);
  };
  return (
    <EntryPage title="Sign in" text="You'll continue on your provider's page, then come back here.">
      <div className="space-y-3">
        <FormError error={problem ? new Error(problem) : null} />
        <Button tone="primary" className="!h-9 w-full" loading={leaving} onClick={start}>
          {info.provider ? `Continue with ${info.provider}` : "Continue"}
        </Button>
      </div>
    </EntryPage>
  );
}
