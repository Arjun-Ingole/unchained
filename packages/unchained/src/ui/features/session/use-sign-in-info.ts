import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";

export interface SignInInfo {
  app: string;
  mode: "dev" | "oidc" | "custom";
  /** The provider's name, if the app gives one. */
  provider?: string | null;
}
/** What anyone may know before signing in: the app's name and how to get in. */
export const useSignInInfo = () =>
  useQuery({
    queryKey: ["signin"],
    queryFn: () => api<SignInInfo>("signin"),
    staleTime: Number.POSITIVE_INFINITY,
  });
