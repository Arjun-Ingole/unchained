import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import type { Identity } from "../../store/people.ts";
import type { OidcOptions } from "./config.ts";
import { isLocal } from "./config.ts";

const TIMEOUT_MS = 10_000;
const DISCOVERY_TTL_MS = 3_600_000;
const CLOCK_SKEW_SECONDS = 60;
/** Only signatures made with the provider's private key. Never "none" or a shared secret. */
const ALGORITHMS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "EdDSA",
];

const Discovery = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  authorization_response_iss_parameter_supported: z.boolean().optional(),
});
type Provider = z.infer<typeof Discovery> & { keys: ReturnType<typeof createRemoteJWKSet> };

/** The account is genuine, but this app's rules don't let it in. */
export class NotAllowed extends Error {}

/**
 * Everything one sign-in needs is derived from a random id that only the person's browser has, in
 * a cookie. So the database holds nothing that could finish someone else's sign-in.
 */
const derive = (id: string, use: "state" | "nonce" | "verifier") =>
  createHmac("sha256", id).update(use).digest("base64url");

export const newSignInId = () => randomBytes(32).toString("base64url");

export function stateMatches(id: string, state: string | null): boolean {
  const expected = Buffer.from(derive(id, "state"));
  const given = Buffer.from(state ?? "");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Signs people in with one OpenID Connect provider: code flow with PKCE, state and nonce. */
export class Oidc {
  private cached?: { provider: Promise<Provider>; until: number };

  constructor(
    private options: OidcOptions,
    private redirectUri: string,
  ) {}

  /** Where to send the browser to sign in. */
  async startUrl(id: string): Promise<string> {
    const { authorization_endpoint } = await this.provider();
    const url = new URL(authorization_endpoint);
    const challenge = createHash("sha256").update(derive(id, "verifier")).digest("base64url");
    for (const [name, value] of Object.entries({
      response_type: "code",
      client_id: this.options.clientId,
      redirect_uri: this.redirectUri,
      scope: "openid email profile",
      state: derive(id, "state"),
      nonce: derive(id, "nonce"),
      code_challenge: challenge,
      code_challenge_method: "S256",
    })) {
      url.searchParams.set(name, value);
    }
    return url.href;
  }

  /** Turns the provider's answer into a checked identity. Throws if anything doesn't add up. */
  async finish(id: string, answer: URLSearchParams): Promise<Identity> {
    const provider = await this.provider();
    const iss = answer.get("iss");
    if (iss ? iss !== provider.issuer : provider.authorization_response_iss_parameter_supported) {
      throw new Error("The answer came from a different issuer");
    }
    const code = answer.get("code");
    if (!code) throw new Error(`The provider answered "${answer.get("error")?.slice(0, 100)}"`);
    const idToken = await this.redeem(provider, code, derive(id, "verifier"));
    return this.identify(provider, idToken, derive(id, "nonce"));
  }

  private async redeem(provider: Provider, code: string, verifier: string): Promise<string> {
    const { clientId, clientSecret } = this.options;
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.redirectUri,
      code_verifier: verifier,
    });
    const headers: Record<string, string> = { Accept: "application/json" };
    const methods = provider.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
    if (methods.includes("client_secret_basic")) {
      const form = (s: string) => new URLSearchParams({ s }).toString().slice(2);
      headers.Authorization = `Basic ${Buffer.from(`${form(clientId)}:${form(clientSecret)}`).toString("base64")}`;
    } else {
      body.set("client_id", clientId);
      body.set("client_secret", clientSecret);
    }
    const res = await fetch(provider.token_endpoint, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`The token endpoint answered ${res.status}`);
    return z.object({ id_token: z.string() }).parse(await res.json()).id_token;
  }

  private async identify(provider: Provider, idToken: string, nonce: string): Promise<Identity> {
    const { clientId, issuer, assumeEmailVerified } = this.options;
    const { payload } = await jwtVerify(idToken, provider.keys, {
      // Google documents both forms for its own tokens.
      issuer:
        issuer === "https://accounts.google.com"
          ? [issuer, "accounts.google.com"]
          : provider.issuer,
      audience: clientId,
      algorithms: ALGORITHMS,
      clockTolerance: CLOCK_SKEW_SECONDS,
      requiredClaims: ["exp", "iat", "sub", "nonce"],
    });
    if (payload.nonce !== nonce) throw new Error("The ID token was made for another sign-in");
    const shared = Array.isArray(payload.aud) && payload.aud.length > 1;
    if ((shared || payload.azp !== undefined) && payload.azp !== clientId) {
      throw new Error("The ID token was made for another app");
    }
    const email = z.email().safeParse(payload.email);
    if (!email.success) throw new NotAllowed("The account has no email address");
    // Some providers send the text "true" instead of a boolean.
    const verified = payload.email_verified ?? assumeEmailVerified;
    if (verified !== true && verified !== "true") throw new NotAllowed("Unverified email address");
    this.checkDomain(email.data, payload);
    return {
      issuer: provider.issuer,
      subject: payload.sub as string,
      email: email.data.toLowerCase(),
      name: typeof payload.name === "string" && payload.name ? payload.name : email.data,
    };
  }

  /** Without a list every domain passes. With one, anything missing or unexpected doesn't. */
  private checkDomain(email: string, claims: Record<string, unknown>): void {
    const { allowedDomains, domainClaim } = this.options;
    if (allowedDomains === undefined) return;
    const domain = domainClaim ? claims[domainClaim] : email.slice(email.lastIndexOf("@") + 1);
    const allowed = allowedDomains.map((d) => d.toLowerCase());
    if (typeof domain !== "string" || !allowed.includes(domain.toLowerCase())) {
      throw new NotAllowed("Email domain not allowed");
    }
  }

  private provider(): Promise<Provider> {
    if (!this.cached || this.cached.until < Date.now()) {
      const provider = this.discover();
      this.cached = { provider, until: Date.now() + DISCOVERY_TTL_MS };
      // A failure isn't remembered, so the next sign-in tries again.
      provider.catch(() => {
        this.cached = undefined;
      });
    }
    return this.cached.provider;
  }

  private async discover(): Promise<Provider> {
    const { issuer } = this.options;
    const res = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`The sign-in provider answered ${res.status}`);
    const found = Discovery.parse(await res.json());
    if (found.issuer !== issuer) {
      throw new Error(`The provider calls itself "${found.issuer}", not "${issuer}"`);
    }
    for (const address of [found.authorization_endpoint, found.token_endpoint, found.jwks_uri]) {
      const url = new URL(address);
      if (url.protocol !== "https:" && !isLocal(url.hostname)) {
        throw new Error("The provider's addresses must use https");
      }
    }
    const keys = createRemoteJWKSet(new URL(found.jwks_uri), { timeoutDuration: TIMEOUT_MS });
    return { ...found, keys };
  }
}
