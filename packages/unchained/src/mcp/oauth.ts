import { z } from "zod";
import type { Human } from "../core/define.ts";
import { AppError } from "../core/errors.ts";
import type { Kernel } from "../core/kernel.ts";
import type { Tokens } from "../store/oauth.ts";
import { ClientMetadataLoader, isMetadataUrl } from "./client-metadata.ts";

/*
 * OAuth 2.1 for MCP clients, following the 2026-07-28 revision of the MCP authorization spec:
 * public clients with PKCE, tokens bound to this server, and one grant per consent. The grant is
 * an ordinary agent, so every limit that applies to agents applies here too.
 */

export const SCOPES = ["read", "propose"] as const;

/** An error for the program, in the form OAuth prescribes. */
export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const isLocal = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

/** The spec demands HTTPS, except on the developer's own machine. */
export const oauthAvailable = (origin: string) => {
  const url = new URL(origin);
  return url.protocol === "https:" || isLocal(url.hostname);
};

/** Where codes may be sent: an https address, or a program on the person's own machine. */
function isRedirectUri(uri: string): boolean {
  if (!URL.canParse(uri) || uri.includes("#") || /[\s\\]/.test(uri)) return false;
  const url = new URL(uri);
  if (url.username || url.password) return false;
  return url.protocol === "https:" || (url.protocol === "http:" && isLocal(url.hostname));
}

/**
 * Exact comparison. The one exception is the port of a program on the person's own machine, which
 * is only known once it runs (RFC 8252, section 7.3).
 */
function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  const [a, b] = [new URL(registered), new URL(given)];
  if (a.protocol !== "http:" || !isLocal(a.hostname)) return false;
  a.port = "";
  b.port = "";
  return a.href === b.href;
}

export const metadata = (origin: string, name: string) => ({
  resource: {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: name,
  },
  server: {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  },
});

const Registration = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().trim().max(200).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

/** What a program puts in the address of the consent screen. */
export const AuthorizeRequest = z.object({
  response_type: z.literal("code", "This program asked for an unsupported way of connecting."),
  client_id: z.string().min(1).max(500),
  redirect_uri: z.string().min(1).max(2000),
  code_challenge: z
    .string("This program doesn't protect its sign-in (PKCE), so it can't be connected.")
    .regex(/^[A-Za-z0-9_-]{43}$/, "This program sent an invalid code challenge."),
  code_challenge_method: z.literal("S256", "This program must protect its sign-in with S256."),
  resource: z.string("This program didn't say which server it wants to use."),
  state: z.string().max(4000).optional(),
  scope: z.string().max(1000).optional(),
});
export type AuthorizeRequest = z.infer<typeof AuthorizeRequest>;

interface Client {
  name: string;
  /** Where its description was loaded from. Null for a program that only registered a name. */
  site: string | null;
}

export class OAuth {
  constructor(
    private kernel: Kernel,
    private loader = new ClientMetadataLoader(),
  ) {}

  /** RFC 7591. Kept for programs that can't identify themselves with a web address yet. */
  async register(body: unknown) {
    const parsed = Registration.safeParse(body);
    if (!parsed.success) {
      throw new OAuthError("invalid_client_metadata", "Send redirect_uris and a client_name.");
    }
    const { redirect_uris, client_name, grant_types, response_types } = parsed.data;
    if (!redirect_uris.every(isRedirectUri)) {
      const rule = "Redirect addresses must use https, or http on the person's own machine.";
      throw new OAuthError("invalid_redirect_uri", rule);
    }
    if (
      (grant_types && !grant_types.includes("authorization_code")) ||
      (response_types && !response_types.includes("code"))
    ) {
      throw new OAuthError("invalid_client_metadata", "Only the authorization code flow works.");
    }
    const client = await this.kernel.store.oauth.register(client_name || "Agent", redirect_uris);
    return {
      client_id: client.id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.name,
      redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  /**
   * Checks what a program asks for. Problems are shown to the person, never sent to the program:
   * redirecting before someone agreed would let anyone use this app to forward people elsewhere.
   */
  private async check(origin: string, q: AuthorizeRequest): Promise<Client> {
    const unknown = () => new AppError("invalid", "This program isn't registered. Connect again.");
    let client: Client;
    let allowed: string[];
    if (isMetadataUrl(q.client_id)) {
      const host = new URL(q.client_id).host;
      if (host === new URL(origin).host) throw unknown();
      const found = await this.loader.load(q.client_id);
      client = { name: found.name, site: host };
      allowed = found.redirectUris;
    } else {
      const found = await this.kernel.store.oauth.client(q.client_id);
      if (!found) throw unknown();
      await this.kernel.store.oauth.seen(found.id);
      client = { name: found.name, site: null };
      allowed = found.redirectUris;
    }
    const match =
      isRedirectUri(q.redirect_uri) &&
      allowed.some((uri) => isRedirectUri(uri) && sameRedirect(uri, q.redirect_uri));
    if (!match) {
      throw new AppError("invalid", "This program sent an address it hasn't registered.");
    }
    if (!isThisServer(origin, q.resource)) {
      throw new AppError("invalid", "This program asked for access to a different server.");
    }
    return client;
  }

  /** What the consent screen shows. */
  async describe(origin: string, h: Human, q: AuthorizeRequest) {
    const client = await this.check(origin, q);
    const redirect = new URL(q.redirect_uri);
    return {
      client: {
        /** Chosen by the program itself, so show `site` and `redirectHost` next to it. */
        name: client.name.slice(0, 80),
        site: client.site,
        redirectHost: redirect.host,
        /** Any program on the person's machine could be asking. Warn about it. */
        local: isLocal(redirect.hostname),
      },
      wantsToPropose: !!q.scope?.split(" ").includes("propose"),
      resources: this.kernel.access.readable(h).map((r) => ({ name: r.name, label: r.label })),
    };
  }

  /** Records the person's answer and returns where to send them next. */
  async decide(
    origin: string,
    h: Human,
    q: AuthorizeRequest,
    answer:
      | { approve: false }
      | { approve: true; name: string; resources: string[]; canPropose: boolean; days: number },
  ): Promise<string> {
    await this.check(origin, q);
    const back = (params: Record<string, string>) => {
      const all = new URLSearchParams({ ...params, iss: origin });
      if (q.state !== undefined) all.set("state", q.state);
      return `${q.redirect_uri}${q.redirect_uri.includes("?") ? "&" : "?"}${all}`;
    };
    if (!answer.approve) return back({ error: "access_denied" });
    const resources = [...new Set(answer.resources)];
    for (const name of resources) this.kernel.access.resource(h, name);
    const code = await this.kernel.store.oauth.createCode({
      clientId: q.client_id,
      redirectUri: q.redirect_uri,
      challenge: q.code_challenge,
      audience: `${origin}/mcp`,
      userId: h.id,
      approved: {
        name: answer.name,
        resources,
        canPropose: answer.canPropose,
        days: answer.days,
        site: new URL(q.redirect_uri).host,
        mfa: !!h.mfa,
      },
    });
    return back({ code });
  }

  /** The token endpoint. `form` holds the body, in which no field may appear twice. */
  async token(origin: string, form: URLSearchParams) {
    const field = (name: string) => {
      const value = form.get(name);
      if (!value) throw new OAuthError("invalid_request", `Missing ${name}.`);
      return value;
    };
    const clientId = field("client_id");
    const resource = form.get("resource");
    if (resource && !isThisServer(origin, resource)) {
      throw new OAuthError("invalid_target", "Tokens from here only work on this server.");
    }
    const { oauth } = this.kernel.store;
    let tokens: Tokens | null;
    switch (field("grant_type")) {
      case "authorization_code":
        tokens = await oauth.redeem({
          code: field("code"),
          clientId,
          redirectUri: field("redirect_uri"),
          verifier: field("code_verifier"),
        });
        break;
      case "refresh_token":
        tokens = await oauth.refresh(field("refresh_token"), clientId);
        break;
      default:
        throw new OAuthError("unsupported_grant_type", "Use a code or a refresh token.");
    }
    if (!tokens) throw new OAuthError("invalid_grant", "This is no longer valid. Connect again.");
    return {
      access_token: tokens.access,
      token_type: "Bearer",
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refresh,
      scope: tokens.canPropose ? "read propose" : "read",
    };
  }
}

/** Hosts may be written in capitals, and a trailing slash means the same. */
function isThisServer(origin: string, resource: string): boolean {
  if (!URL.canParse(resource) || resource.includes("#")) return false;
  return new URL(resource).href.replace(/\/$/, "") === `${origin}/mcp`;
}
