import { z } from "zod";
import { AppError, notFound } from "../../core/errors.ts";
import type { Kernel } from "../../core/kernel.ts";
import { AuthorizeRequest, metadata, OAuth, OAuthError, oauthAvailable } from "../../mcp/oauth.ts";
import { type Context, json, readText, rootRoute, route } from "../http.ts";

/** One per app, because it remembers the descriptions of programs for a while. */
const services = new WeakMap<Kernel, OAuth>();
function oauth({ kernel, origin }: Context): OAuth {
  if (!oauthAvailable(origin)) throw notFound();
  const service = services.get(kernel) ?? new OAuth(kernel);
  services.set(kernel, service);
  return service;
}

const Answer = z.discriminatedUnion("approve", [
  z.object({ request: AuthorizeRequest, approve: z.literal(false) }),
  z.object({
    request: AuthorizeRequest,
    approve: z.literal(true),
    name: z.string().trim().min(1).max(80),
    resources: z.array(z.string()).min(1, "Choose at least one resource"),
    canPropose: z.boolean(),
    days: z.number().int().min(1).max(90),
  }),
]);

/** For the consent screen at /oauth/authorize. Its address holds the program's request. */
export const oauthRoutes = [
  route("GET", "/oauth/request", async (c) => {
    const keys = [...c.url.searchParams.keys()];
    const q = AuthorizeRequest.safeParse(Object.fromEntries(c.url.searchParams));
    if (!q.success || new Set(keys).size < keys.length) {
      const why = q.error?.issues[0]?.message ?? "This program sent an unclear request.";
      throw new AppError("invalid", why);
    }
    return oauth(c).describe(c.origin, c.user, q.data);
  }),
  route("POST", "/oauth/decision", async (c) => {
    const { request, ...answer } = await c.body(Answer);
    return { redirect: await oauth(c).decide(c.origin, c.user, request, answer) };
  }),
];

/** Answers a program. Errors follow OAuth instead of the form our own API uses. */
const forPrograms = (handle: (c: Context) => Promise<Response>) => async (c: Context) => {
  try {
    return await handle(c);
  } catch (e) {
    if (!(e instanceof OAuthError)) throw e;
    return json({ error: e.code, error_description: e.message }, e.status);
  }
};

const BODY_SECONDS = 10;
/** Anything that isn't JSON becomes null, which registration refuses in the form OAuth expects. */
async function jsonBody(req: Request): Promise<unknown> {
  const text = await readText(req, BODY_SECONDS);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function form({ req }: Context): Promise<URLSearchParams> {
  if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    throw new OAuthError("invalid_request", "Send a form.");
  }
  const data = new URLSearchParams(await readText(req, BODY_SECONDS));
  const keys = [...data.keys()];
  if (new Set(keys).size < keys.length) {
    throw new OAuthError("invalid_request", "A field appears twice.");
  }
  // We never give out secrets, so a program that sends one is confused about who it talks to.
  if (req.headers.has("authorization") || data.has("client_secret")) {
    throw new OAuthError("invalid_client", "Clients here have no secret.", 401);
  }
  return data;
}

const resourceMetadata = async (c: Context) => {
  oauth(c);
  return json(metadata(c.origin, c.kernel.app.name).resource);
};

export const oauthRootRoutes = [
  rootRoute("GET", "/.well-known/oauth-protected-resource/mcp", resourceMetadata),
  rootRoute("GET", "/.well-known/oauth-protected-resource", resourceMetadata),
  rootRoute("GET", "/.well-known/oauth-authorization-server", async (c) => {
    oauth(c);
    return json(metadata(c.origin, c.kernel.app.name).server);
  }),
  rootRoute(
    "POST",
    "/oauth/register",
    forPrograms(async (c) => json(await oauth(c).register(await jsonBody(c.req)), 201)),
  ),
  rootRoute(
    "POST",
    "/oauth/token",
    forPrograms(async (c) => json(await oauth(c).token(c.origin, await form(c)))),
  ),
  rootRoute(
    "POST",
    "/oauth/revoke",
    forPrograms(async (c) => {
      oauth(c);
      const data = await form(c);
      const [token, client] = [data.get("token"), data.get("client_id")];
      if (!token || !client) throw new OAuthError("invalid_request", "Missing token or client_id.");
      await c.kernel.store.oauth.revoke(token, client);
      // Always the same answer, so this can't be used to find out which tokens exist.
      return json({});
    }),
  ),
];
