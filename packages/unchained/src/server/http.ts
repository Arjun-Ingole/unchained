import type { z } from "zod";
import type { Human } from "../core/define.ts";
import { AppError } from "../core/errors.ts";
import type { Kernel } from "../core/kernel.ts";
import type { Auth } from "./auth/config.ts";
import type { SessionPolicy, SignedIn } from "./auth/current.ts";
import type { Oidc } from "./auth/oidc.ts";

export interface Context {
  req: Request;
  url: URL;
  /** Values of the ":name" parts of the route's path, already decoded. */
  params: Record<string, string>;
  kernel: Kernel;
  auth: Auth;
  /** Set in "oidc" mode. */
  oidc: Oidc | null;
  /** The app's public address, without a trailing slash. */
  origin: string;
  policy: SessionPolicy;
  /** True when served over HTTPS, so cookies must be marked Secure. */
  secure: boolean;
  /** Reads and validates the JSON body. */
  body<T>(schema: z.ZodType<T>): Promise<T>;
}
export type UserContext = Context & SignedIn & { user: Human };

interface RouteOptions {
  /** Also works for someone who still has to pass or set up two-factor authentication. */
  beforeMfa?: true;
  /** Counts against a stricter limit than other requests. Use "expensive" for slow work. */
  limit?: "expensive" | "mfa";
  /** Takes a body of up to MAX_LARGE_BODY, from people who are signed in. */
  large?: true;
}
export type Route = { method: string; path: string } & (
  | ({ access: "user"; handle: (c: UserContext) => Promise<unknown> } & RouteOptions)
  | { access: "public"; handle: (c: Context) => Promise<unknown> }
);

/** A route for signed-in people. Return data for JSON, or a Response for anything else. */
export const route = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  handle: (c: UserContext) => Promise<unknown>,
  options: RouteOptions = {},
): Route => ({ method, path, access: "user", handle, ...options });

/** A route anyone can call without signing in. Use it only for signing in. */
export const publicRoute = (
  method: "GET" | "POST",
  path: string,
  handle: (c: Context) => Promise<unknown>,
): Route => ({ method, path, access: "public", handle });

export interface RootRoute {
  method: string;
  path: string;
  handle: (c: Context) => Promise<Response>;
}
/**
 * A route outside /api that other sites and programs must reach, such as a sign-in redirect or an
 * OAuth token endpoint. It has no cross-site protection, so it is never told who is signed in and
 * must not read the session cookie. Anything done as the signed-in person belongs in route().
 */
export const rootRoute = (
  method: "GET" | "POST" | "OPTIONS",
  path: string,
  handle: RootRoute["handle"],
): RootRoute => ({ method, path, handle });

/** Matches "/r/:resource/:id" against path segments and returns the named values. */
export function match(pattern: string, segments: string[]): Record<string, string> | null {
  const parts = pattern.slice(1).split("/");
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of parts.entries()) {
    const value = segments[i] as string;
    if (part.startsWith(":")) {
      if (!value) return null;
      params[part.slice(1)] = value;
    } else if (part !== value) return null;
  }
  return params;
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

export const MAX_BODY = 1024 * 1024;
export const MAX_LARGE_BODY = 8 * MAX_BODY;

/**
 * Reads a whole body, within a size and a time limit. Do this before checking who is asking: a
 * body sent slowly would otherwise let someone act on access they lost in the meantime.
 */
export async function readText(req: Request, seconds: number, max = MAX_BODY): Promise<string> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => late.reject(new AppError("invalid", "The request took too long to arrive.")),
    seconds * 1000,
  );
  try {
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), late.promise]);
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > max) throw new AppError("invalid", "The request is too large.");
      text += decoder.decode(value, { stream: true });
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function parseBody<T>(text: string, schema: z.ZodType<T>): T {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Left undefined, which the schema refuses with its own message.
  }
  const parsed = schema.safeParse(data);
  if (parsed.success) return parsed.data;
  throw new AppError("invalid", parsed.error.issues[0]?.message ?? "Invalid request");
}

// --- cookies -------------------------------------------------------------------

/** Over HTTPS the __Host- prefix stops other subdomains from planting a cookie of this name. */
const cookieName = (name: string, secure: boolean) => `${secure ? "__Host-" : ""}unchained_${name}`;

export function readCookie(req: Request, name: string, secure: boolean): string | undefined {
  const start = `${cookieName(name, secure)}=`;
  return req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(start))
    ?.slice(start.length);
}
export const writeCookie = (
  name: string,
  value: string,
  o: { maxAge: number; sameSite: "Strict" | "Lax"; secure: boolean },
) =>
  `${cookieName(name, o.secure)}=${value}; HttpOnly; SameSite=${o.sameSite}; Path=/; Max-Age=${o.maxAge}${o.secure ? "; Secure" : ""}`;

export const sessionToken = (req: Request, secure: boolean) => readCookie(req, "session", secure);
export const sessionCookie = (value: string, maxAge: number, secure: boolean) =>
  writeCookie("session", value, { maxAge, sameSite: "Strict", secure });
