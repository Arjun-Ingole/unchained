import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";

export interface MfaState {
  enabled: boolean;
  required: boolean;
  passed: boolean;
  recoveryCodesLeft: number;
}
const queryFn = () => api<MfaState>("mfa");

export const useMfa = () => useQuery({ queryKey: ["mfa"], queryFn });

/**
 * Asks the server once and then keeps the answer. Used to choose between entering a code and
 * setting up: a refresh halfway, when someone switches to their authenticator app and back, must
 * not swap the screen and lose the recovery codes on it.
 */
export const useMfaOnce = () =>
  useQuery({
    queryKey: ["mfa", "once"],
    queryFn,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
