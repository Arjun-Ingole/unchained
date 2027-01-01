import type { Role } from "../../core/define.ts";

export interface OidcOptions {
  /** The provider's exact issuer address, e.g. https://your-company.okta.com. */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Shown on the sign-in button. */
  name?: string;
  /** Only these email domains may sign in. An empty list lets nobody in. */
  allowedDomains?: string[];
  /** Read the domain from this claim instead of the email address. google() uses "hd". */
  domainClaim?: string;
  /**
   * Accept accounts whose provider says nothing about email_verified. Only for a provider where
   * your company creates every account, such as single-tenant Entra. "false" is always refused.
   */
  assumeEmailVerified?: boolean;
  /**
   * What happens to someone who passes every check but hasn't been added yet. "deny" is the
   * default. With roles (possibly none), they are added with exactly those.
   */
  join?: "deny" | { roles: Role[] };
}

export type Auth =
  /** Pick any user without a password. Refuses to start in production or on a public address. */
  | { mode: "dev" }
  /** Sign in with Google, Okta, Entra, Auth0 or any other OpenID Connect provider. */
  | ({ mode: "oidc" } & OidcOptions)
  /**
   * Return the verified email for this request, e.g. from your SSO proxy or session library.
   * You manage sessions, so you also vouch for two-factor: return `mfa: true` only if this
   * sign-in really passed it. A plain email means it didn't.
   */
  | {
      mode: "custom";
      authenticate: (req: Request) => Promise<CustomIdentity> | CustomIdentity;
    };
export type CustomIdentity = string | { email: string; mfa?: boolean } | null;

/**
 * Google sign-in. Domains are checked against the Workspace account ("hd"), because anyone can
 * make a personal Google account with a work address and keep it after leaving.
 */
export const google = (
  options: Pick<OidcOptions, "clientId" | "clientSecret" | "allowedDomains" | "join">,
): Auth => ({
  mode: "oidc",
  name: "Google",
  issuer: "https://accounts.google.com",
  domainClaim: "hd",
  ...options,
});

export const isLocal = (host: string) => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);

/** Refuses secrets that anyone could know or guess. Development sign-in has nothing to protect. */
export function checkSecret(auth: Auth, secret: string): void {
  const known = /development-only|do-not-use|change-?me|your-secret/i.test(secret);
  // 32 random hex characters practically always hold more different ones than this.
  const varied = new Set(secret).size >= 8;
  if (auth.mode !== "dev" && (known || !varied)) {
    throw new Error(
      "This secret is a placeholder. Use a random one, for example from: openssl rand -hex 32",
    );
  }
}

/** Stops the app from starting with a sign-in that would be unsafe where it runs. */
export function checkAuth(auth: Auth, origin: URL, hostname = "localhost"): void {
  const local = isLocal(origin.hostname);
  if (auth.mode === "dev") {
    if (process.env.NODE_ENV === "production" || !local || !isLocal(hostname)) {
      throw new Error(
        "Development sign-in has no passwords. Use auth mode 'oidc' or 'custom' here.",
      );
    }
  }
  if (auth.mode === "oidc") {
    if (!auth.clientId || !auth.clientSecret) {
      throw new Error("Sign-in needs a clientId and a clientSecret.");
    }
    for (const [what, url] of [
      ["The app's origin", origin],
      ["The issuer", new URL(auth.issuer)],
    ] as const) {
      if (url.protocol !== "https:" && !isLocal(url.hostname)) {
        throw new Error(`${what} must use https.`);
      }
    }
  }
}
