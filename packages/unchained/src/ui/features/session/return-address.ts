export type SignInProblem = "expired" | "cancelled" | "not_allowed" | "failed";

const MESSAGES: Record<SignInProblem, string> = {
  expired: "That sign-in took too long or was already used. Please start again.",
  cancelled: "You stopped before sign-in was finished.",
  not_allowed:
    "That account can't use this app. Choose another account, or ask an admin to add you.",
  failed:
    "Sign-in didn't work. Try again. If it keeps happening, tell whoever looks after this app.",
};

/** Why the last sign-in didn't work, in words. Anything unexpected in the address is ignored. */
export function signInProblem(search: string): string | null {
  const why = new URLSearchParams(search).get("sign_in") ?? "";
  return Object.hasOwn(MESSAGES, why) ? MESSAGES[why as SignInProblem] : null;
}

/** Where to go after signing in: exactly where the person is now, without the last problem. */
export function returnAddress({ pathname, search }: { pathname: string; search: string }): string {
  const params = new URLSearchParams(search);
  // Otherwise left as it is, because rewriting a query can change how it is encoded.
  if (!params.has("sign_in")) return pathname + search;
  params.delete("sign_in");
  return params.size ? `${pathname}?${params}` : pathname;
}
