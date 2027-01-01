import { beforeAll, describe, expect, test } from "bun:test";
import { createHandler } from "../src/server/index.ts";
import {
  clientAddress,
  Limiter,
  type LimitOptions,
  type RateLimited,
} from "../src/server/limits.ts";
import { browser } from "./browser.ts";
import { ORIGIN, setup } from "./setup.ts";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
const app = (limits: LimitOptions, more = {}) =>
  createHandler(t.kernel, {
    auth: { mode: "dev" },
    origin: ORIGIN,
    assets: new Map(),
    limits,
    ...more,
  });
const signIn = (handle: ReturnType<typeof app>, address: string, forwarded?: string) =>
  handle(
    new Request(`${ORIGIN}/api/login`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        ...(forwarded ? { "X-Forwarded-For": forwarded } : {}),
      },
      body: JSON.stringify({ email: "sam@acme.test" }),
    }),
    address,
  ).then((r) => r.status);

test("refills steadily and says how long to wait", () => {
  let now = 0;
  const limiter = new Limiter(6, () => now);
  const wait = () => {
    try {
      limiter.take("a");
      return 0;
    } catch (e) {
      return (e as RateLimited).retryAfter;
    }
  };
  for (let i = 0; i < 6; i++) expect(wait()).toBe(0);
  expect(wait()).toBe(10);
  limiter.take("b"); // Others aren't affected.
  now = 9_000;
  expect(wait()).toBe(1);
  now = 10_000;
  expect(wait()).toBe(0);
  expect(wait()).toBe(10);
  expect(() => new Limiter(0)).toThrow("at least 1");
});

describe("sign-in", () => {
  test("is limited per address", async () => {
    const handle = app({ signIn: 2 });
    expect(await signIn(handle, "10.0.0.1")).toBe(200);
    expect(await signIn(handle, "10.0.0.1")).toBe(200);
    expect(await signIn(handle, "10.0.0.1")).toBe(429);
    expect(await signIn(handle, "10.0.0.2")).toBe(200);
  });

  test("ignores X-Forwarded-For unless told how many proxies to trust", async () => {
    const direct = app({ signIn: 1 });
    expect(await signIn(direct, "10.0.0.1", "1.1.1.1")).toBe(200);
    expect(await signIn(direct, "10.0.0.1", "2.2.2.2")).toBe(429);
    const proxied = app({ signIn: 1 }, { trustedProxies: 1 });
    expect(await signIn(proxied, "10.0.0.1", "1.1.1.1")).toBe(200);
    expect(await signIn(proxied, "10.0.0.1", "2.2.2.2")).toBe(200);
    // Whatever the caller put in front of our proxy's entry doesn't count.
    expect(await signIn(proxied, "10.0.0.1", "9.9.9.9, 2.2.2.2")).toBe(429);
  });

  test("counts an IPv6 network as one caller", () => {
    const at = (address: string) => clientAddress(new Request(ORIGIN), address, 0);
    expect(at("2001:db8:1:2::1")).toBe(at("2001:db8:1:2:ffff::9"));
    expect(at("2001:db8:1:2::1")).not.toBe(at("2001:db8:1:3::1"));
    expect(at("::ffff:10.0.0.1")).not.toBe(at("::ffff:10.0.0.2"));
    const few = new Request(ORIGIN, { headers: { "X-Forwarded-For": "1.1.1.1" } });
    expect(clientAddress(few, "10.0.0.1", 2)).toBe("10.0.0.1");
  });
});

describe("signed-in people and agents", () => {
  test("are limited each on their own, with Retry-After", async () => {
    const handle = app({ api: 2 });
    const [sam, priya] = [browser(handle), browser(handle)];
    await sam.login("sam");
    await priya.login("priya");
    await sam.get("/me");
    await sam.get("/me");
    const res = await sam.visit("/api/me");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect((await res.json()).code).toBe("rate_limited");
    expect((await priya.get("/me")).status).toBe(200);
  });

  test("two-factor and slow requests have lower limits", async () => {
    const handle = app({ mfa: 1, expensive: 1 });
    const ana = browser(handle);
    await ana.login("ana");
    await ana.post("/mfa/setup");
    expect((await ana.post("/mfa/setup")).status).toBe(429);
    expect((await ana.get("/people/unused")).status).toBe(200);
    expect((await ana.get("/people/unused")).status).toBe(429);
    expect((await ana.get("/me")).status).toBe(200);
  });

  test("wrong agent tokens are limited by address, without locking out working agents", async () => {
    const handle = app({ agentSignIn: 2 });
    const { token } = await t.agent(t.sam);
    const call = async (bearer: string | null, address = "10.0.0.1") => {
      const headers = {
        "Content-Type": "application/json",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      };
      const init = { method: "POST", headers, body: "{}" };
      return (await handle(new Request(`${ORIGIN}/mcp`, init), address)).status;
    };
    const other = (await t.agent(t.sam)).token;
    expect(await call(token)).not.toBe(401);
    expect([await call("uca_a"), await call("uct_b"), await call("uca_c")]).toEqual([
      401, 401, 429,
    ]);
    // Someone else's agent at the same address, with a token not seen before, is not locked out.
    expect([401, 429]).not.toContain(await call(other));
    expect([401, 429]).not.toContain(await call(token));
    expect(await call("uca_a", "10.0.0.2")).toBe(401);
    // A program that is only asking where to sign in costs nothing, so it always gets an answer.
    expect(await call(null)).toBe(401);
  });

  test("each agent has its own MCP allowance", async () => {
    const handle = app({ mcp: 1 });
    const call = async (token: string) => {
      const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
      const init = { method: "POST", headers, body: "{}" };
      return (await handle(new Request(`${ORIGIN}/mcp`, init))).status;
    };
    const [a, b] = [await t.agent(t.sam), await t.agent(t.sam)];
    expect(await call(a.token)).not.toBe(429);
    expect(await call(a.token)).toBe(429);
    expect(await call(b.token)).not.toBe(429);
  });
});

describe("sessions", () => {
  const handle = () => app({});

  test("are listed, and can be ended one by one or all at once", async () => {
    const h = handle();
    const [one, two, three, priya] = [browser(h), browser(h), browser(h), browser(h)];
    await t.systemPg.exec("DELETE FROM unchained.sessions");
    for (const b of [one, two, three]) await b.login("sam");
    await priya.login("priya");
    const list = (await one.get("/sessions")).body as { id: string; current: boolean }[];
    expect(list).toHaveLength(3);
    expect(JSON.stringify(list)).not.toContain(one.jar.get("unchained_session") as string);
    const other = list.find((s) => !s.current)?.id;
    expect((await priya.del(`/sessions/${other}`)).status).toBe(404);
    expect((await one.del(`/sessions/${other}`)).status).toBe(200);
    expect((await one.post("/sessions/end-others")).body).toEqual({ ended: 1 });
    expect((await one.get("/sessions")).body).toHaveLength(1);
    expect((await two.get("/me")).status).toBe(401);
    expect((await three.get("/me")).status).toBe(401);
    expect((await priya.get("/me")).status).toBe(200);
  });

  test("end when unused for a while, and at a fixed time however much they are used", async () => {
    const b = browser(handle());
    await b.login("sam");
    // Use moves the idle limit, but never the absolute one.
    await t.systemPg.exec(`UPDATE unchained.sessions SET seen_at = now() - interval '5 minutes',
      idle_at = now() + interval '1 minute', expires_at = now() + interval '5 minutes'`);
    expect((await b.get("/me")).status).toBe(200);
    const { rows } = await t.systemPg.query<{ idle: boolean; fixed: boolean }>(
      `SELECT bool_and(idle_at > now() + interval '1 hour') AS idle,
         bool_and(expires_at < now() + interval '6 minutes') AS fixed
       FROM unchained.sessions WHERE seen_at > now() - interval '1 minute'`,
    );
    expect(rows[0]).toEqual({ idle: true, fixed: true });
    await t.systemPg.exec("UPDATE unchained.sessions SET idle_at = now()");
    expect((await b.get("/me")).status).toBe(401);
    await b.login("sam");
    await t.systemPg.exec("UPDATE unchained.sessions SET expires_at = now()");
    expect((await b.get("/me")).status).toBe(401);
  });
});
