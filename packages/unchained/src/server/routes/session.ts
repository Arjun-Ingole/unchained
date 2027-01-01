import { z } from "zod";
import { AppError, notFound } from "../../core/errors.ts";
import { manifest } from "../../core/manifest.ts";
import { usesOf } from "../../core/uses.ts";
import { auditActor } from "../../store/audit.ts";
import { startSession } from "../auth/start-session.ts";
import {
  type Context,
  json,
  publicRoute,
  route,
  sessionCookie,
  type UserContext,
} from "../http.ts";

const devOnly = (c: Context) => {
  if (c.auth.mode !== "dev") throw notFound();
};
/** In custom mode sessions are kept elsewhere, so there is nothing here to manage. */
const ownSession = (c: UserContext) => {
  if (!c.session) throw notFound();
  return c.session;
};

async function endSessions(c: UserContext, which: { id?: string; except?: string }) {
  const { sessions, audit } = c.kernel.store;
  return c.kernel.store.transaction(async (tx) => {
    const ended = await sessions.endFor(tx, c.user.id, which);
    if (ended) {
      const detail = ended === 1 ? "1 session" : `${ended} sessions`;
      await audit.append(tx, { kind: "sessions_ended", actor: auditActor(c.user), detail });
    }
    return ended;
  });
}

export const sessionRoutes = [
  /** What the sign-in screen needs to draw itself. */
  publicRoute("GET", "/signin", async ({ auth, kernel }) => ({
    app: kernel.app.name,
    mode: auth.mode,
    ...(auth.mode === "oidc" ? { provider: auth.name ?? null, start: "/auth/start" } : {}),
  })),
  publicRoute("GET", "/login", async (c) => {
    devOnly(c);
    const people = await c.kernel.store.people.all();
    return people.map(({ email, name, roles }) => ({ email, name, roles }));
  }),
  publicRoute("POST", "/login", async (c) => {
    devOnly(c);
    const { email } = await c.body(z.object({ email: z.string() }));
    const user = await c.kernel.store.people.byEmail(email);
    if (!user) throw new AppError("unauthenticated", "Unknown user.");
    const cookie = await startSession(c, user, "Development sign-in");
    return json({ ok: true }, 200, { "Set-Cookie": cookie });
  }),
  route(
    "POST",
    "/logout",
    async (c) => {
      if (c.session) await c.kernel.store.sessions.end(c.session.token);
      return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0, c.secure) });
    },
    { beforeMfa: true },
  ),
  route("GET", "/me", async ({ kernel, user, auth, mfa }) => ({
    app: kernel.app.name,
    user: { id: user.id, name: user.name, email: user.email, roles: user.roles },
    auditor: kernel.access.isAuditor(user),
    admin: kernel.access.isAdmin(user),
    accessRequests: !!kernel.app.admins?.length,
    mfa: {
      enabled: mfa.enabled,
      required: mfa.required,
      passed: !!user.mfa,
      /** False when sign-in, and so two-factor, is handled outside this app. */
      managedHere: auth.mode !== "custom",
    },
    dev: auth.mode === "dev",
    resources: manifest(kernel, user),
    dashboards: kernel.dashboards.list(user),
    pages: kernel.pages.list(user),
    endpoints: kernel.endpoints.list(user),
    uses: await usesOf(kernel, user),
  })),

  route("GET", "/sessions", async (c) => {
    const current = ownSession(c).id;
    const all = await c.kernel.store.sessions.list(c.user.id);
    return all.map((s) => ({ ...s, current: s.id === current }));
  }),
  route("DELETE", "/sessions/:id", async (c) => {
    ownSession(c);
    if (!(await endSessions(c, { id: c.params.id as string }))) throw notFound();
    return { ok: true };
  }),
  route("POST", "/sessions/end-others", async (c) => ({
    ended: await endSessions(c, { except: ownSession(c).id }),
  })),
];
