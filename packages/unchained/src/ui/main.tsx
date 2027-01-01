import { CSPProvider } from "@base-ui/react/csp-provider";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Shell, ShellSkeleton } from "./app/shell.tsx";
import { Asker, Problem, Toaster, TooltipProvider } from "./components/index.ts";
import { SecondStep } from "./features/session/second-step.tsx";
import { SignIn } from "./features/session/sign-in.tsx";
import { StepUp } from "./features/session/step-up.tsx";
import { ApiError, api, queryClient } from "./lib/api.ts";
import { applyTheme } from "./lib/apply-theme.ts";
import type { Me } from "./lib/types.ts";

applyTheme();

const needsSecondStep = (e: Error | null) => e instanceof ApiError && e.code === "mfa_required";

function App() {
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("me"),
    staleTime: 60_000,
    // Setting up two-factor makes this succeed before the recovery codes are saved. Coming back
    // from another window must not open the app over them.
    refetchOnWindowFocus: (q) => !needsSecondStep(q.state.error),
    refetchOnReconnect: (q) => !needsSecondStep(q.state.error),
  });
  if (me.error instanceof ApiError && me.error.status === 401) return <SignIn />;
  if (me.data) return <Shell me={me.data} />;
  if (needsSecondStep(me.error)) return <SecondStep error={me.error as Error} />;
  if (me.error) return <Problem error={me.error} retry={() => me.refetch()} />;
  return <ShellSkeleton />;
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    {/* Our security policy blocks style tags. The few rules they would add are in styles.css. */}
    <CSPProvider disableStyleElements>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delay={450} closeDelay={60}>
          <App />
          <StepUp />
          <Asker />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </CSPProvider>
  </StrictMode>,
);
