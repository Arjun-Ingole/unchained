import { notFound } from "../../core/errors.ts";
import type { Identity } from "../../store/people.ts";
import { NotAllowed, newSignInId, stateMatches } from "../auth/oidc.ts";
import { startSession } from "../auth/start-session.ts";
import { type Context, readCookie, rootRoute, writeCookie } from "../http.ts";

const MINUTES = 10;

/** Why a sign-in didn't work. The screen turns these into words. */
export type SignInProblem = "expired" | "cancelled" | "not_allowed" | "failed";

/** A path in this app, whatever was asked for. Never another site. */
function localPath(c: Context, to: string | null): string {
  const url = URL.parse(to ?? "/", c.origin);
  if (url?.origin !== c.origin || !to?.startsWith("/")) return "/";
  // "/.//evil.test" is on this site, but its path alone would lead to another one.
  return url.pathname.startsWith("//") ? "/" : url.pathname + url.search + url.hash;
}

/**
 * Continues in the app from a page of our own instead of a redirect. The browser came here from
 * the provider's site, and it holds back SameSite=Strict cookies until that chain is broken.
 */
function continueTo(path: string, cookies: string[]): Response {
  const to = path.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${to}"><title>Signing in</title><a href="${to}">Continue</a>`,
    { headers },
  );
}

const flowCookie = (c: Context, id: string, minutes: number) =>
  // Lax, because the provider's redirect back to us starts on another site.
  writeCookie("sign_in", id, { maxAge: minutes * 60, sameSite: "Lax", secure: c.secure });

const problem = (c: Context, why: SignInProblem) =>
  continueTo(`/?sign_in=${why}`, [flowCookie(c, "", 0)]);

async function refuse(c: Context, who: Identity, why: string): Promise<Response> {
  await c.kernel.store.audit.write({
    kind: "login_refused",
    actor: { kind: "human", id: "", name: who.email },
    detail: `Not signed in: ${why}`,
  });
  return problem(c, "not_allowed");
}

export const signInRoutes = [
  rootRoute("GET", "/auth/start", async (c) => {
    if (!c.oidc) throw notFound();
    const id = newSignInId();
    const location = await c.oidc.startUrl(id).catch((e) => {
      console.error("[unchained] can't reach the sign-in provider:", e);
      return null;
    });
    if (!location) return problem(c, "failed");
    await c.kernel.store.signIns.start(id, localPath(c, c.url.searchParams.get("to")), MINUTES);
    return new Response(null, {
      status: 302,
      headers: {
        Location: location,
        "Set-Cookie": flowCookie(c, id, MINUTES),
        "Cache-Control": "no-store",
      },
    });
  }),

  rootRoute("GET", "/auth/callback", async (c) => {
    if (!c.oidc || c.auth.mode !== "oidc") throw notFound();
    const answer = c.url.searchParams;
    const id = readCookie(c.req, "sign_in", c.secure);
    if (!id || !stateMatches(id, answer.get("state"))) return problem(c, "expired");
    const returnTo = await c.kernel.store.signIns.finish(id);
    if (returnTo === null) return problem(c, "expired");
    if (answer.get("error") === "access_denied") return problem(c, "cancelled");

    let who: Identity;
    try {
      who = await c.oidc.finish(id, answer);
    } catch (e) {
      // Error messages from the token check name the failed claim, never the token.
      console.error("[unchained] sign-in failed:", e instanceof Error ? e.message : "unknown");
      return problem(c, e instanceof NotAllowed ? "not_allowed" : "failed");
    }
    const { join } = c.auth;
    const roles = join && join !== "deny" ? join.roles : null;
    const found = await c.kernel.store.people.signIn(who, roles);
    if ("refused" in found) return refuse(c, who, found.refused);
    if (found.joined) {
      await c.kernel.store.audit.write({
        kind: "person_added",
        actor: { kind: "human", id: found.human.id, name: found.human.name },
        detail: `Joined by signing in, with ${found.human.roles.join(", ") || "no roles"}`,
      });
    }
    const session = await startSession(
      c,
      found.human,
      `Signed in with ${c.auth.name ?? who.issuer}`,
    );
    return continueTo(returnTo, [flowCookie(c, "", 0), session]);
  }),
];
