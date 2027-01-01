import type { Human } from "../../core/define.ts";
import { type Context, sessionCookie, sessionToken } from "../http.ts";

/** Signs someone in with a new token and returns the cookie. Any earlier session here ends. */
export async function startSession(c: Context, user: Human, detail: string): Promise<string> {
  const { sessions, audit } = c.kernel.store;
  const earlier = sessionToken(c.req, c.secure);
  if (earlier) await sessions.end(earlier);
  const device = c.req.headers.get("user-agent") ?? "";
  const token = await sessions.create(user.id, { ...c.policy, device });
  await audit.write({
    kind: "login",
    actor: { kind: "human", id: user.id, name: user.name },
    detail,
  });
  return cookieFor(c, token);
}

export const cookieFor = (c: Context, token: string) =>
  sessionCookie(token, c.policy.hours * 3600, c.secure);
