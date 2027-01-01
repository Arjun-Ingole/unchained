import { toast } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useCodeForm } from "./use-code-form.tsx";

/** The second step of signing in, on its own page or in a dialog. */
export function useVerify(onDone: () => void) {
  const form = useCodeForm({
    id: "verify-code",
    autoFocus: true,
    recovery: true,
    send: (code) => api("mfa/verify", "POST", { code }),
    onDone: () => {
      if (form.recovering) {
        toast({
          title: "Recovery code used",
          description: "It won't work again. You can make new ones on your account page.",
        });
      }
      onDone();
    },
  });
  const text = form.recovering
    ? "Use one of the codes you saved when you set up two-factor authentication."
    : "Open your authenticator app and enter the code it shows for this app.";
  return { ...form, text };
}
