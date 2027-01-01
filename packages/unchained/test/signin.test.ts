import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { OidcOptions } from "../src/server/auth/config.ts";
import { createHandler, google, serve } from "../src/server/index.ts";
import { browser } from "./browser.ts";
import { CLIENT, fakeIssuer, type TokenChanges } from "./fake-issuer.ts";
import { ORIGIN, SECRET, setup } from "./setup.ts";

let t: Awaited<ReturnType<typeof setup>>;
let idp: Awaited<ReturnType<typeof fakeIssuer>>;
beforeAll(async () => {
  [t, idp] = await Promise.all([setup(), fakeIssuer()]);
  spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => idp?.stop());

const app = (options: Partial<OidcOptions> = {}, origin = ORIGIN) =>
  createHandler(t.kernel, {
    auth: { mode: "oidc", issuer: idp.issuer, ...CLIENT, ...options },
    origin,
    assets: new Map(),
    limits: { signIn: 1000 },
  });
/** Signs in from start to finish and returns the browser and where it ended up. */
async function signIn(change: TokenChanges = {}, options: Partial<OidcOptions> = {}, to = "/") {
  const b = browser(app(options));
  const start = await b.visit(`/auth/start?to=${encodeURIComponent(to)}`);
  const back = await idp.approve(start.headers.get("location") ?? "", change);
  const res = await b.visit(back);
  const page = await res.text();
  return { b, back, res, page, went: /url=([^"]*)"/.exec(page)?.[1] };
}

describe("signing in with a provider", () => {
  test("works, and protects the session as strictly as before", async () => {
    const { b, res, went } = await signIn({}, {}, "/r/invoices?sort=amount");
    expect(went).toBe("/r/invoices?sort=amount");
    const session = res.headers.getSetCookie().find((c) => c.startsWith("unchained_session="));
    expect(session).toContain("HttpOnly; SameSite=Strict");
    // A page of our own, not a redirect: the browser wouldn't send the strict cookie after one.
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await b.get("/me")).body.user.email).toBe("sam@acme.test");
    expect((await t.audit())[0]).toMatchObject({ kind: "login", actor: { name: "Sam Okafor" } });
  });

  test("sends the provider state, nonce and a PKCE challenge, and no secret", async () => {
    const res = await browser(app()).visit("/auth/start");
    const q = new URL(res.headers.get("location") ?? "").searchParams;
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(new Set([q.get("state"), q.get("nonce"), q.get("code_challenge")]).size).toBe(3);
    expect(q.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(res.headers.get("location")).not.toContain("secret");
    expect(res.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Lax");
  });

  test("uses cookies over HTTPS that other subdomains can't plant", async () => {
    const origin = "https://tools.acme.test";
    const res = await app({}, origin)(new Request(`${origin}/auth/start`));
    expect(res.headers.get("set-cookie")).toMatch(
      /^__Host-unchained_sign_in=.*Path=\/;.*; Secure$/,
    );
  });

  test("replaces an earlier session instead of reusing its token", async () => {
    const { b } = await signIn();
    const old = b.jar.get("unchained_session");
    const start = await b.visit("/auth/start");
    await b.visit(await idp.approve(start.headers.get("location") ?? ""));
    expect(b.jar.get("unchained_session")).not.toBe(old);
    const thief = browser(app());
    thief.jar.set("unchained_session", old as string);
    expect((await thief.get("/me")).status).toBe(401);
  });

  test("never continues to another site", async () => {
    for (const to of ["https://evil.test/", "//evil.test", "/\\evil.test", "/.//evil.test", "x"]) {
      expect((await signIn({}, {}, to)).went).toBe("/");
    }
    const { page } = await signIn({}, {}, '/r/x?q="><script>');
    expect(page).not.toContain("<script>");
  });
});

describe("refuses a token that", () => {
  const now = Math.floor(Date.now() / 1000);
  const cases: [string, TokenChanges][] = [
    ["is signed with another key", { forged: true }],
    ["isn't signed", { unsigned: true }],
    ["is signed with the client secret", { symmetric: true }],
    ["has expired", { claims: { iat: now - 900, exp: now - 600 } }],
    ["never expires", { claims: { exp: undefined } }],
    ["was made for another app", { claims: { aud: "other-app" } }],
    ["is shared with an app that asked for it", { claims: { aud: ["ops-app", "x"], azp: "x" } }],
    ["comes from another issuer", { claims: { iss: "https://evil.test" } }],
    ["belongs to another sign-in", { claims: { nonce: "other" } }],
    ["has no nonce", { claims: { nonce: undefined } }],
  ];
  for (const [name, change] of cases) {
    test(name, async () => {
      const { b, went } = await signIn(change);
      expect(went).toBe("/?sign_in=failed");
      expect((await b.get("/me")).status).toBe(401);
    });
  }
});

describe("refuses an answer that", () => {
  test("was used before", async () => {
    const { b, back } = await signIn();
    const cookies = new Map(b.jar);
    expect(await (await b.visit(back)).text()).toContain("sign_in=expired");

    // Even with the original cookie, a state works once.
    const c = browser(app());
    const start = await c.visit("/auth/start");
    const answer = await idp.approve(start.headers.get("location") ?? "");
    const flow = c.jar.get("unchained_sign_in") as string;
    await c.visit(answer);
    c.jar.clear();
    c.jar.set("unchained_sign_in", flow);
    expect(await (await c.visit(answer)).text()).toContain("sign_in=expired");
    expect(c.jar.has("unchained_session")).toBe(false);
    expect(cookies.has("unchained_sign_in")).toBe(false);
  });

  test("was started in another browser", async () => {
    const attacker = browser(app());
    const start = await attacker.visit("/auth/start");
    const answer = await idp.approve(start.headers.get("location") ?? "");
    const victim = browser(app());
    await victim.visit("/auth/start");
    for (const b of [victim, browser(app())]) {
      expect(await (await b.visit(answer)).text()).toContain("sign_in=expired");
      expect(b.jar.has("unchained_session")).toBe(false);
    }
  });

  test("took too long, names another issuer, or says no", async () => {
    const late = browser(app());
    const start = await late.visit("/auth/start");
    await t.systemPg.exec("UPDATE unchained.sign_ins SET expires_at = now() - interval '1 s'");
    const answer = await idp.approve(start.headers.get("location") ?? "");
    expect(await (await late.visit(answer)).text()).toContain("sign_in=expired");

    const attempt = async (change: (url: URL) => void) => {
      const b = browser(app());
      const begun = await b.visit("/auth/start");
      const url = new URL(await idp.approve(begun.headers.get("location") ?? ""));
      change(url);
      return (await b.visit(url.href)).text();
    };
    expect(await attempt((u) => u.searchParams.set("iss", "https://evil.test"))).toContain(
      "failed",
    );
    expect(await attempt((u) => u.searchParams.delete("iss"))).toContain("sign_in=failed");
    expect(await attempt((u) => u.searchParams.set("error", "access_denied"))).toContain(
      "cancelled",
    );
  });
});

describe("only lets in the right people", () => {
  const refused = async (claims: object, options: Partial<OidcOptions> = {}) => {
    const { b, went } = await signIn({ claims: { ...claims } }, options);
    expect(went).toBe("/?sign_in=not_allowed");
    expect((await b.get("/me")).status).toBe(401);
  };

  test("unverified or missing email addresses are refused", async () => {
    await refused({ email_verified: false });
    await refused({ email_verified: undefined });
    await refused({ email: undefined });
    // assumeEmailVerified only fills in for a provider that says nothing.
    await refused({ email_verified: false }, { assumeEmailVerified: true });
    const { went } = await signIn(
      { claims: { email_verified: undefined } },
      { assumeEmailVerified: true },
    );
    expect(went).toBe("/");
  });

  test("the domain list fails closed", async () => {
    expect((await signIn({}, { allowedDomains: ["ACME.test"] })).went).toBe("/");
    await refused({}, { allowedDomains: [] });
    await refused({}, { allowedDomains: ["other.test"] });
    await refused({ email: "sam@acme.test.evil.test" }, { allowedDomains: ["acme.test"] });
    // With a domain claim, a matching email address isn't enough.
    const workspace = { allowedDomains: ["acme.test"], domainClaim: "hd" };
    await refused({}, workspace);
    await refused({ hd: "evil.test" }, workspace);
    expect((await signIn({ claims: { hd: "acme.test" } }, workspace)).went).toBe("/");
    expect(google(CLIENT)).toMatchObject({ domainClaim: "hd" });
  });

  test("strangers are refused unless joining is switched on", async () => {
    const stranger = { sub: "new-1", email: "New@acme.test", name: "New Person" };
    await refused(stranger);
    expect((await t.audit())[0]).toMatchObject({
      kind: "login_refused",
      actor: { name: "new@acme.test" },
    });
    await refused(stranger, { join: "deny" });
    const { b } = await signIn({ claims: stranger }, { join: { roles: ["support"] } });
    expect((await b.get("/me")).body.user).toMatchObject({
      email: "new@acme.test",
      roles: ["support"],
    });
    expect(() => app({ join: { roles: ["suport"] } })).toThrow('no role "suport"');
  });

  test("deactivated people are refused", async () => {
    await t.kernel.store.people.setActive("priya@acme.test", false);
    await refused({ sub: "priya-1", email: "priya@acme.test" }, { join: { roles: [] } });
    await t.kernel.store.people.setActive("priya@acme.test", true);
  });

  test("an email address given to someone else opens nothing", async () => {
    await signIn({ claims: { sub: "lena-1", email: "lena@acme.test" } });
    await refused({ sub: "someone-else", email: "lena@acme.test" });
    // The account itself still works after its address changed.
    const { b } = await signIn({ claims: { sub: "lena-1", email: "lena.f@acme.test" } });
    expect((await b.get("/me")).body.user.email).toBe("lena@acme.test");
  });
});

test("provider and development sign-in don't mix", async () => {
  const b = browser(app());
  expect((await b.login("sam")).status).toBe(404);
  expect((await b.get("/login")).status).toBe(404);
  expect((await b.get("/signin")).body).toMatchObject({ mode: "oidc", start: "/auth/start" });
  const dev = { auth: { mode: "dev" }, origin: ORIGIN, assets: new Map() } as const;
  expect((await createHandler(t.kernel, dev)(new Request(`${ORIGIN}/auth/start`))).status).toBe(
    404,
  );
});

test("unsafe settings stop the app from starting", async () => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const options = { auth: { mode: "dev" }, origin: ORIGIN, assets: new Map() } as const;
    expect(() => createHandler(t.kernel, options)).toThrow("no passwords");
    await expect(
      serve({} as never, { system: t.company, secret: SECRET, auth: { mode: "dev" } }),
    ).rejects.toThrow("no passwords");
  } finally {
    process.env.NODE_ENV = before;
  }
  expect(() => app({}, "http://tools.acme.test")).toThrow("must use https");
  expect(() => app({ issuer: "http://idp.test" })).toThrow("must use https");
  expect(() => app({ clientSecret: "" })).toThrow("clientSecret");
});

test("known or weak secrets only work with development sign-in", async () => {
  const auth = { mode: "custom", authenticate: () => null } as const;
  for (const secret of [
    "development-only-secret-do-not-use-in-production",
    "please-changeme-please-changeme-please",
    "x".repeat(64),
  ]) {
    await expect(serve({} as never, { system: t.company, secret, auth })).rejects.toThrow("secret");
  }
  // A good one gets past this check and fails on the empty definition instead.
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  await expect(serve({} as never, { system: t.company, secret, auth })).rejects.not.toThrow(
    "secret",
  );
});

test("the example refuses to run with real sign-in and no secret", async () => {
  const main = new URL("../../../examples/ops/main.ts", import.meta.url).pathname;
  const { UNCHAINED_SECRET: _, ...env } = process.env;
  const run = Bun.spawn([process.execPath, main], {
    env: { ...env, GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", DATA_DIR: "memory://" },
    stderr: "pipe",
    stdout: "ignore",
  });
  expect(await new Response(run.stderr).text()).toContain("UNCHAINED_SECRET");
  expect(await run.exited).not.toBe(0);
}, 20_000);

test("in custom mode the callback decides who it is and whether two-factor was passed", async () => {
  const make = (answer: unknown) =>
    browser(
      createHandler(t.kernel, {
        auth: { mode: "custom", authenticate: () => answer as string },
        origin: ORIGIN,
        assets: new Map(),
      }),
    );
  const email = "sam@acme.test";
  expect((await make(null).get("/me")).status).toBe(401);
  expect((await make("nobody@acme.test").get("/me")).status).toBe(401);
  expect((await make(email).get("/me")).body.mfa.passed).toBe(false);
  expect((await make({ email, mfa: "no" }).get("/me")).body.mfa.passed).toBe(false);
  expect((await make({ email, mfa: true }).get("/me")).body.mfa.passed).toBe(true);
  for (const path of ["/mfa", "/sessions"]) expect((await make(email).get(path)).status).toBe(404);
});
