import type { Human } from "../../core/define.ts";
import { AppError } from "../../core/errors.ts";
import type { Kernel } from "../../core/kernel.ts";
import { sessionToken } from "../http.ts";
import type { Auth } from "./config.ts";

/** How long a sign-in lasts: until unused for `idleMinutes`, and never longer than `hours`. */
export interface SessionPolicy {
  idleMinutes: number;
  hours: number;
}
export const SESSION_POLICY: SessionPolicy = { idleMinutes: 120, hours: 12 };

export interface SignedIn {
  user: Human;
  /** Null in custom mode, where the session is yours. */
  session: { id: string; token: string } | null;
  mfa: {
    /** They have set up an authenticator app here. */
    enabled: boolean;
    /** One of their roles may only be used with two-factor. */
    required: boolean;
    /** What is missing before they can use the app. */
    missing: "code" | "setup" | "provider" | null;
  };
}

/** Who is making this request, looked up again every time so lost access counts at once. */
export async function currentUser(
  kernel: Kernel,
  auth: Auth,
  policy: SessionPolicy,
  req: Request,
  secure: boolean,
): Promise<SignedIn | null> {
  const needs = kernel.access.needsMfa;
  if (auth.mode === "custom") {
    const found = await auth.authenticate(req);
    const { email, mfa = false } = typeof found === "string" ? { email: found } : (found ?? {});
    const person = email ? await kernel.store.people.byEmail(email) : null;
    if (!person) return null;
    const user = { ...person, mfa: mfa === true };
    const required = needs(user);
    const missing = required && !user.mfa ? "provider" : null;
    return { user, session: null, mfa: { enabled: false, required, missing } };
  }
  const token = sessionToken(req, secure);
  const found = token ? await kernel.store.sessions.get(token, policy.idleMinutes) : null;
  if (!token || !found) return null;
  const { user, id, mfaEnabled: enabled } = found;
  const required = needs(user);
  const missing = user.mfa ? null : enabled ? "code" : required ? "setup" : null;
  return { user, session: { id, token }, mfa: { enabled, required, missing } };
}

export const mfaMissing = (missing: "code" | "setup" | "provider") =>
  new AppError(
    "mfa_required",
    {
      code: "Enter your two-factor code to continue.",
      setup: "Set up two-factor authentication to continue.",
      provider: "Sign in with two-factor authentication on your company's sign-in page.",
    }[missing],
  );
