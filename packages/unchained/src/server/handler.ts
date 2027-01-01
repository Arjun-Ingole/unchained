import type { Agent } from "../core/define.ts";
import { AppError, notFound } from "../core/errors.ts";
import type { Kernel } from "../core/kernel.ts";
import { handleMcp } from "../mcp/server.ts";
import { type Auth, checkAuth } from "./auth/config.ts";
import { currentUser, mfaMissing, SESSION_POLICY, type SessionPolicy } from "./auth/current.ts";
import { Oidc } from "./auth/oidc.ts";
import {
  type Context,
  json,
  MAX_LARGE_BODY,
  match,
  parseBody,
  type Route,
  readText,
} from "./http.ts";
import { clientAddress, createLimits, type LimitOptions, RateLimited } from "./limits.ts";
import { rootRoutes, routes } from "./routes/index.ts";
import type { Assets } from "./ui-build.ts";

/** Pictures are the only thing that can come from elsewhere, and only from where the app says. */
const policyOf = (imageHosts: string[]) =>
  `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src ${["'self' data:", ...imageHosts.map((h) => `https://${h}`)].join(" ")}; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

/** How much longer than other bodies a large one may take to arrive. */
const LARGE_TIMES = 6;
/**
 * Answers once the app has started and as long as it can answer at all. It doesn't ask a database:
 * anyone can call this, and restarting the app doesn't repair a database.
 */
const HEALTH = "/healthz";

export interface HandlerOptions {
  auth: Auth;
  origin: string;
  assets: Assets;
  session?: Partial<SessionPolicy>;
  /** Requests allowed per minute. Counted in this process only. */
  limits?: LimitOptions;
  /**
   * How many proxies of your own stand in front of the app and add to X-Forwarded-For. Leave it
   * out when there are none: callers could otherwise make up their address.
   */
  trustedProxies?: number;
  /** How long a request's body may take to arrive. */
  bodySeconds?: number;
}
/** `address` is the connection's IP address. Without it, all callers share one sign-in limit. */
export type Handler = (req: Request, address?: string) => Promise<Response>;

export function createHandler(kernel: Kernel, opts: HandlerOptions): Handler {
  const origin = new URL(opts.origin);
  checkAuth(opts.auth, origin);
  const { auth } = opts;
  const join = auth.mode === "oidc" && auth.join && auth.join !== "deny" ? auth.join.roles : [];
  for (const role of join) {
    if (!kernel.people.roles.has(role)) throw new Error(`join: there is no role "${role}"`);
  }
  const oidc = auth.mode === "oidc" ? new Oidc(auth, `${origin.origin}/auth/callback`) : null;
  const secure = origin.protocol === "https:";
  const policy = { ...SESSION_POLICY, ...opts.session };
  const limits = createLimits(opts.limits);
  const bodySeconds = opts.bodySeconds ?? 10;
  const headers = {
    ...HEADERS,
    "Content-Security-Policy": policyOf(kernel.app.imageHosts ?? []),
  };

  const context = (
    req: Request,
    url: URL,
    params: Record<string, string>,
    text?: string,
  ): Context => ({
    req,
    url,
    params,
    kernel,
    auth: opts.auth,
    oidc,
    origin: origin.origin,
    policy,
    secure,
    body: async (schema) => parseBody(text ?? (await readText(req, bodySeconds)), schema),
  });

  /** Only people who are signed in may make us read a large body. They are checked again after it. */
  async function bodyOf(r: Route, req: Request): Promise<string> {
    if (r.access !== "user" || !r.large) return readText(req, bodySeconds);
    const me = await currentUser(kernel, opts.auth, policy, req, secure);
    if (!me) throw new AppError("unauthenticated", "Sign in to continue.");
    limits.api.take(me.user.id);
    return readText(req, bodySeconds * LARGE_TIMES, MAX_LARGE_BODY);
  }

  async function api(req: Request, url: URL, path: string[], from: string): Promise<Response> {
    if (req.method !== "GET") {
      // Blocks cross-site requests, in addition to the SameSite cookie.
      if (req.headers.get("origin") !== origin.origin) {
        throw new AppError("forbidden", "Cross-site request refused.");
      }
      if (!req.headers.get("content-type")?.startsWith("application/json")) {
        throw new AppError("invalid", "Send JSON.");
      }
    }
    for (const r of routes) {
      const params = r.method === req.method ? match(r.path, path) : null;
      if (!params) continue;
      // First the whole body, then who is asking. See readText().
      const c = context(req, url, params, await bodyOf(r, req));
      let result: unknown;
      if (r.access === "public") {
        limits.signIn.take(`${from} ${r.path}`);
        result = await r.handle(c);
      } else {
        const me = await currentUser(kernel, opts.auth, policy, req, secure);
        if (!me) throw new AppError("unauthenticated", "Sign in to continue.");
        limits.api.take(me.user.id);
        if (r.limit) limits[r.limit].take(me.user.id);
        if (me.mfa.missing && !r.beforeMfa) throw mfaMissing(me.mfa.missing);
        result = await r.handle({ ...c, ...me });
      }
      return result instanceof Response ? result : json(result);
    }
    throw notFound();
  }

  /** The only place where an MCP request is matched to an agent. */
  async function authenticateAgent(req: Request, address: string): Promise<Agent | null> {
    const token = /^Bearer (uc[at]_\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!token) return null;
    const agent = await kernel.store.agents.byToken(token, `${origin.origin}/mcp`);
    // Only wrong tokens count. Hosted agents share addresses, so refusing before looking would let
    // one caller lock out everyone else's. Tokens are far too long to guess at any speed.
    if (!agent) limits.agentSignIn.take(address);
    return agent;
  }

  async function mcp(req: Request, address: string): Promise<Response> {
    const from = req.headers.get("origin");
    if (from && from !== origin.origin) throw new AppError("forbidden", "Unknown origin.");
    const body = req.body ? await readText(req, bodySeconds) : null;
    const agent = await authenticateAgent(req, address);
    if (!agent) {
      // Tells MCP clients where to start signing in.
      const metadata = `${origin.origin}/.well-known/oauth-protected-resource/mcp`;
      const error =
        "Missing, expired or revoked agent token. Its owner may have to connect it again.";
      return json({ error, code: "unauthenticated" }, 401, {
        "WWW-Authenticate": `Bearer resource_metadata="${metadata}"`,
      });
    }
    limits.mcp.take(agent.id);
    const { method, headers, signal } = req;
    return handleMcp(kernel, agent, new Request(req.url, { method, headers, signal, body }));
  }

  async function dispatch(req: Request, address: string): Promise<Response> {
    const url = new URL(req.url);
    // Before the host is checked: a health check uses an address of its own. It says nothing else.
    if (url.pathname === HEALTH && (req.method === "GET" || req.method === "HEAD")) {
      return new Response("ok", { headers: { "Cache-Control": "no-store" } });
    }
    // Refusing unknown hosts stops DNS-rebinding attacks on local and internal servers.
    if (url.host !== origin.host) throw new AppError("forbidden", "Unknown host.");
    const path = url.pathname.slice(1).split("/").map(decodeURIComponent);
    const from = clientAddress(req, address, opts.trustedProxies ?? 0);
    if (path[0] === "mcp") return mcp(req, from);
    if (path[0] === "api") return api(req, url, path.slice(1), from);
    for (const r of rootRoutes) {
      const params = r.method === req.method ? match(r.path, path) : null;
      if (!params) continue;
      limits.signIn.take(`${from} ${r.path}`);
      return r.handle(context(req, url, params));
    }
    if (req.method !== "GET" && req.method !== "HEAD") throw notFound();
    // Unknown paths get the app, which does its own routing.
    const asset = opts.assets.get(url.pathname) ?? opts.assets.get("/");
    if (!asset) throw notFound();
    return new Response(asset.body, {
      headers: {
        "Content-Type": asset.type,
        "Cache-Control": asset.immutable ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  }

  function failure(e: unknown): Response {
    if (e instanceof RateLimited) {
      const headers = { "Retry-After": String(e.retryAfter) };
      return json({ error: e.message, code: e.code }, e.status, headers);
    }
    if (e instanceof AppError) return json({ error: e.message, code: e.code }, e.status);
    if (e instanceof URIError) return json({ error: "Invalid address.", code: "invalid" }, 400);
    const id = crypto.randomUUID().slice(0, 8);
    console.error(`[unchained] error ${id}:`, e);
    return json({ error: `Something went wrong (reference ${id}).`, code: "internal" }, 500);
  }

  return async (req, address = "unknown") => {
    const res = await dispatch(req, address).catch(failure);
    for (const [name, value] of Object.entries(headers)) res.headers.set(name, value);
    if (secure) res.headers.set("Strict-Transport-Security", "max-age=31536000");
    return res;
  };
}
