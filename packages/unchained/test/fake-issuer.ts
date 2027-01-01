import { createHash, randomUUID } from "node:crypto";
import type { Server } from "bun";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";

export const CLIENT = { clientId: "ops-app", clientSecret: "client secret/+" };

interface Issued {
  challenge: string;
  redirectUri: string;
  idToken: string;
}
export interface TokenChanges {
  claims?: JWTPayload;
  /** Sign with a key the issuer never published, under the published key's id. */
  forged?: boolean;
  /** No signature at all ("alg": "none"). */
  unsigned?: boolean;
  /** Signed with the client secret, as if a symmetric algorithm had been agreed. */
  symmetric?: boolean;
}

/** An OpenID Connect provider running in the test process, strict about everything we send it. */
export async function fakeIssuer() {
  const [real, other] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
  const jwk = { ...(await exportJWK(real.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map<string, Issued>();
  const server: Server<undefined> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req): Promise<Response> => {
      const { pathname } = new URL(req.url);
      if (pathname === "/.well-known/openid-configuration") {
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/keys`,
          authorization_response_iss_parameter_supported: true,
        });
      }
      if (pathname === "/keys") return Response.json({ keys: [jwk] });
      if (pathname === "/token") return token(req);
      return new Response("", { status: 404 });
    },
  });
  const issuer: string = `http://127.0.0.1:${server.port}`;

  async function token(req: Request): Promise<Response> {
    const form = new URLSearchParams(await req.text());
    const code = form.get("code") ?? "";
    const issued = codes.get(code);
    codes.delete(code);
    const [id = "", secret = ""] = atob((req.headers.get("authorization") ?? "").slice(6)).split(
      ":",
    );
    const plain = (s: string) => new URLSearchParams(`s=${s}`).get("s");
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    const valid =
      issued &&
      plain(id) === CLIENT.clientId &&
      plain(secret) === CLIENT.clientSecret &&
      challenge === issued.challenge &&
      form.get("redirect_uri") === issued.redirectUri;
    if (!valid) return Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({ id_token: issued.idToken, access_token: "x", token_type: "Bearer" });
  }

  /** What happens when someone signs in there: returns the address they are sent back to. */
  async function approve(location: string, change: TokenChanges = {}): Promise<string> {
    const q = new URL(location).searchParams;
    const now = Math.floor(Date.now() / 1000);
    const claims: JWTPayload = {
      iss: issuer,
      aud: CLIENT.clientId,
      sub: "account-1",
      iat: now,
      exp: now + 300,
      nonce: q.get("nonce"),
      email: "sam@acme.test",
      email_verified: true,
      name: "Sam Okafor",
      ...change.claims,
    };
    const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const idToken = change.unsigned
      ? `${b64({ alg: "none" })}.${b64(claims)}.`
      : change.symmetric
        ? await new SignJWT(claims)
            .setProtectedHeader({ alg: "HS256", kid: "k1" })
            .sign(new TextEncoder().encode(CLIENT.clientSecret.padEnd(32, "x")))
        : await new SignJWT(claims)
            .setProtectedHeader({ alg: "RS256", kid: "k1" })
            .sign(change.forged ? other.privateKey : real.privateKey);
    const code = randomUUID();
    codes.set(code, {
      challenge: q.get("code_challenge") ?? "",
      redirectUri: q.get("redirect_uri") ?? "",
      idToken,
    });
    const back = new URL(q.get("redirect_uri") ?? "");
    back.searchParams.set("code", code);
    back.searchParams.set("state", q.get("state") ?? "");
    back.searchParams.set("iss", issuer);
    return back.href;
  }
  return { issuer, approve, stop: () => server.stop(true) };
}
