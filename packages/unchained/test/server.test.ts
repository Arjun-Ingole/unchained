import { beforeAll, describe, expect, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Human } from "../src/core/define.ts";
import { createHandler, serve } from "../src/server/index.ts";
import { buildUi } from "../src/server/ui-build.ts";
import { ORIGIN, SECRET, setup } from "./setup.ts";

let t: Awaited<ReturnType<typeof setup>>;
let handle: (req: Request) => Promise<Response>;
beforeAll(async () => {
  t = await setup();
  handle = createHandler(t.kernel, { auth: { mode: "dev" }, origin: ORIGIN, assets: new Map() });
});
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  handle(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
const login = async (name: string) => {
  const res = await post("/api/login", { email: `${name}@acme.test` });
  return res.headers.get("set-cookie") ?? "";
};

describe("http", () => {
  test("nothing is readable without signing in", async () => {
    for (const path of ["me", "r/vendors", "r/vendors/1", "requests", "audit", "agents"]) {
      expect((await handle(new Request(`${ORIGIN}/api/${path}`))).status).toBe(401);
    }
    expect((await post("/mcp", {})).status).toBe(401);
  });

  test("the session cookie is locked down and every response has security headers", async () => {
    const cookie = await login("sam");
    expect(cookie).toContain("HttpOnly; SameSite=Strict");
    const res = await handle(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("script-src 'self';");
    const me = await res.json();
    const vendors = me.resources.find((r: { name: string }) => r.name === "vendors");
    expect(vendors.actions.map((a: { key: string }) => a.key)).toEqual(["edit"]);
  });

  test("refuses cross-site requests and unknown hosts", async () => {
    const cookie = await login("sam");
    const evil = { cookie, Origin: "https://evil.test" };
    expect((await post("/api/logout", {}, evil)).status).toBe(403);
    expect((await post("/api/logout", {}, { cookie, "Content-Type": "text/plain" })).status).toBe(
      422,
    );
    expect((await handle(new Request("http://evil.test/api/me"))).status).toBe(403);
  });

  test("a health check works under any host and says nothing about the app", async () => {
    const check = (url: string, method = "GET") => handle(new Request(url, { method }));
    const res = await check("http://10.0.0.7:3000/healthz");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await check("http://10.0.0.7:3000/healthz", "HEAD")).status).toBe(200);
    for (const path of ["/", "/healthz/", "/healthz/me", "/api/me", "//healthz"]) {
      expect((await check(`http://10.0.0.7:3000${path}`)).status).toBe(403);
    }
    expect((await check("http://10.0.0.7:3000/healthz", "POST")).status).toBe(403);
  });

  test("signing out ends the session on the server", async () => {
    const cookie = await login("sam");
    await post("/api/logout", {}, { cookie });
    expect((await handle(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }))).status).toBe(
      401,
    );
  });

  test("development sign-in refuses to run where others could reach it", async () => {
    const options = { system: t.company, secret: SECRET, auth: { mode: "dev" } } as const;
    await expect(serve(t.kernel.app as never, { ...options, hostname: "0.0.0.0" })).rejects.toThrow(
      "no passwords",
    );
    await expect(
      serve(t.kernel.app as never, { ...options, origin: "https://tools.acme.test" }),
    ).rejects.toThrow("no passwords");
  });
});

test("a real MCP client sees only its tools, and its change waits for a person", async () => {
  const { token } = await t.agent(t.sam, ["vendors"]);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: ((url: string | URL, init?: RequestInit) => handle(new Request(url, init))) as never,
    }),
  );
  const { tools } = await client.listTools();
  expect(tools.map((x) => x.name).sort()).toEqual([
    "get_dashboard",
    "get_vendors",
    "list_my_proposals",
    "list_vendors",
    "propose_vendors_edit",
    "summarize",
  ]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]?.text ?? "";
    return { isError: !!res.isError, text };
  };
  const got = JSON.parse((await call("get_vendors", { id: "8" })).text);
  expect(got.values).toMatchObject({ name: "Vantage Security", bank_account: "••••••" });

  const proposed = await call("propose_vendors_edit", {
    id: "8",
    version: got.version,
    reason: "Vendor moved its head office",
    input: { country: "CA" },
  });
  const { proposal } = JSON.parse(proposed.text);
  expect((await t.kernel.records.get(t.sam, "vendors", "8")).values.country).toBe("US");

  await t.kernel.approvals.decide(t.sam, proposal, true);
  expect((await t.kernel.records.get(t.sam, "vendors", "8")).values.country).toBe("CA");
  expect((await call("list_my_proposals", {})).text).toContain('"status":"done"');
  expect((await call("get_vendors", { id: "999" })).isError).toBe(true);
  await client.close();
});

test("the built UI contains nothing its own security policy would block", async () => {
  const assets = await buildUi();
  const html = (await assets.get("/")?.body.text()) ?? "";
  expect(html).toContain("<script");
  expect(html).not.toMatch(/<style|<script(?![^>]*\ssrc=)|\sstyle=|\son\w+=/);
  for (const [, path = ""] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    expect(assets.has(path)).toBe(true);
  }
  for (const [path, { body }] of assets) {
    if (!path.endsWith(".css")) continue;
    for (const [, url = ""] of (await body.text()).matchAll(/url\(["']?([^"')]+)/g)) {
      expect(assets.has(url)).toBe(true);
    }
  }
});

describe("a request whose body arrives late", () => {
  /** Sends the headers at once and the body only when told to. */
  const slow = (path: string, headers: Record<string, string>, body: object) => {
    let finish = () => {};
    const stream = new ReadableStream({
      start: (c) => {
        finish = () => {
          c.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          c.close();
        };
      },
    });
    const all = { Origin: ORIGIN, "Content-Type": "application/json", ...headers };
    const init = { method: "POST", headers: all, body: stream, duplex: "half" };
    return { answer: handle(new Request(`${ORIGIN}${path}`, init)), finish: () => finish() };
  };

  test("is judged by what the person or agent may do once it is complete", async () => {
    const ana = (await t.kernel.store.people.byEmail("ana@acme.test")) as Human;
    const { id } = (await t.kernel.people.add(
      ana,
      { email: "late@acme.test", name: "Late Comer", roles: ["finance"] },
      "Needed for this test",
    )) as { id: string };
    const late = (await t.kernel.store.people.byId(id)) as Human;
    const cookie = await login("late");
    const { token } = await t.agent(late, ["vendors"]);
    const { version, values } = await t.kernel.records.get(t.priya, "vendors", "3");
    const edit = slow(
      "/api/r/vendors/3/edit",
      { cookie },
      { input: { country: "FR" }, reason: "Sent before being let go", version },
    );
    const call = slow(
      "/mcp",
      { Authorization: `Bearer ${token}`, Accept: "application/json, text/event-stream" },
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_vendors", arguments: {} },
      },
    );
    await Bun.sleep(50);
    await t.kernel.people.deactivate(ana, id, "Left the company today");
    edit.finish();
    call.finish();
    expect((await edit.answer).status).toBe(401);
    expect((await call.answer).status).toBe(401);
    expect((await t.kernel.records.get(t.priya, "vendors", "3")).values.country).toBe(
      values.country,
    );
  });

  test("is refused when it is too large or never ends", async () => {
    const big = await post("/api/login", { email: "x".repeat(1024 * 1024) });
    expect(big.status).toBe(422);
    expect((await big.json()).error).toContain("too large");
    const impatient = createHandler(t.kernel, {
      auth: { mode: "dev" },
      origin: ORIGIN,
      assets: new Map(),
      bodySeconds: 0.05,
    });
    const res = await impatient(
      new Request(`${ORIGIN}/api/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("{")) }),
      }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("too long");
  });
});
