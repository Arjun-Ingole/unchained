import { z } from "zod";
import { AppError, notFound } from "../../core/errors.ts";
import type { CodeResult } from "../../store/mfa.ts";
import { totpUri } from "../../store/totp.ts";
import { cookieFor } from "../auth/start-session.ts";
import { json, route, type UserContext } from "../http.ts";
import { RateLimited } from "../limits.ts";

const Code = z.object({ code: z.string().trim().min(6, "Enter the code").max(40) });
const MaybeCode = z.object({ code: Code.shape.code.optional() });

/** In custom mode two-factor belongs to your own sign-in, so none of this exists. */
const ownSession = (c: UserContext) => {
  if (!c.session) throw notFound();
  return c.session;
};

async function expect(c: UserContext, result: CodeResult): Promise<void> {
  if (result === "ok") return;
  if (result === "off") throw new AppError("conflict", "Two-factor authentication isn't set up.");
  if (result === "wrong") {
    throw new AppError("invalid", "That code isn't right, or it was already used.");
  }
  const seconds = await c.kernel.store.mfa.lockedFor(c.user.id);
  const minutes = Math.ceil(seconds / 60);
  throw new RateLimited(
    seconds,
    `Too many wrong codes. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
  );
}

/** Gives this session a new token that reflects whether it passed two-factor. */
async function renewed(c: UserContext, mfa: boolean, body: object): Promise<Response> {
  const token = await c.kernel.store.sessions.renew(ownSession(c).token, mfa);
  if (!token) throw new AppError("unauthenticated", "Sign in to continue.");
  return json(body, 200, { "Set-Cookie": cookieFor(c, token) });
}

async function replacement(c: UserContext, code?: string): Promise<string> {
  if (!code) throw new AppError("invalid", "Enter a code from your current app.");
  const { mfa } = c.kernel.store;
  let secret = "";
  const result = await mfa.check(c.user, code, async (tx) => {
    secret = await mfa.prepare(tx, c.user);
  });
  await expect(c, result);
  return secret;
}

const duringSignIn = { beforeMfa: true, limit: "mfa" } as const;

export const mfaRoutes = [
  route(
    "GET",
    "/mfa",
    async (c) => {
      ownSession(c);
      return {
        ...c.mfa,
        passed: !!c.user.mfa,
        recoveryCodesLeft: await c.kernel.store.mfa.recoveryCodesLeft(c.user.id),
      };
    },
    { beforeMfa: true },
  ),

  /** The second step of signing in. Takes a code from the app or a recovery code. */
  route(
    "POST",
    "/mfa/verify",
    async (c) => {
      ownSession(c);
      const { code } = await c.body(Code);
      await expect(c, await c.kernel.store.mfa.check(c.user, code));
      return renewed(c, true, { ok: true });
    },
    duringSignIn,
  ),

  /** Prepares an authenticator app. Replacing one that is in use needs a fresh code. */
  route(
    "POST",
    "/mfa/setup",
    async (c) => {
      ownSession(c);
      const { code } = await c.body(MaybeCode);
      const secret =
        (await c.kernel.store.mfa.prepareFirst(c.user)) ?? (await replacement(c, code));
      return { secret, uri: totpUri(secret, c.kernel.app.name, c.user.email) };
    },
    duringSignIn,
  ),
  /** Proves the new app works, switches to it and signs every other session out. */
  route(
    "POST",
    "/mfa/confirm",
    async (c) => {
      const { id } = ownSession(c);
      const { code } = await c.body(Code);
      const { mfa, sessions } = c.kernel.store;
      const { result, codes } = await mfa.confirm(c.user, code, (tx) =>
        sessions.endFor(tx, c.user.id, { except: id }),
      );
      await expect(c, result);
      return renewed(c, true, { recoveryCodes: codes });
    },
    duringSignIn,
  ),

  route(
    "POST",
    "/mfa/recovery-codes",
    async (c) => {
      ownSession(c);
      const { code } = await c.body(Code);
      const { mfa } = c.kernel.store;
      let recoveryCodes: string[] = [];
      const result = await mfa.check(c.user, code, async (tx) => {
        recoveryCodes = await mfa.newRecoveryCodes(tx, c.user);
      });
      await expect(c, result);
      return { recoveryCodes };
    },
    { limit: "mfa" },
  ),
  route(
    "POST",
    "/mfa/disable",
    async (c) => {
      const { id } = ownSession(c);
      if (c.mfa.required) {
        throw new AppError("forbidden", "Your role needs two-factor authentication.");
      }
      const { code } = await c.body(Code);
      const { mfa, sessions } = c.kernel.store;
      const result = await mfa.check(c.user, code, async (tx) => {
        await mfa.remove(tx, c.user.id);
        await c.kernel.store.agents.forgetMfa(tx, c.user.id);
        await sessions.endFor(tx, c.user.id, { except: id });
        await mfa.log(tx, c.user, "mfa_disabled");
      });
      await expect(c, result);
      return renewed(c, false, { ok: true });
    },
    { limit: "mfa" },
  ),
];
