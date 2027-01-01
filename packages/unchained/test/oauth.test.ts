import { beforeAll, describe, expect, test } from "bun:test";
import {
  Client,
  type OAuthClientProvider,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import {
  ClientMetadataLoader,
  type Fetched,
  isMetadataUrl,
  isPublic,
} from "../src/mcp/client-metadata.ts";
import { type AuthorizeRequest, OAuth } from "../src/mcp/oauth.ts";
import { createHandler } from "../src/server/index.ts";
import { challengeOf } from "../src/store/oauth.ts";
import { ORIGIN, setup } from "./setup.ts";

const CALLBACK = "https://claude.example/api/callback";
const VERIFIER = "v".repeat(43);
let t: Awaited<ReturnType<typeof setup>>;
let handle: ReturnType<typeof createHandler>;
beforeAll(async () => {
  t = await setup();
  handle = createHandler(t.kernel, {
    ...{ auth: { mode: "dev" }, origin: ORIGIN, assets: new Map(), limits: { signIn: 10_000 } },
  });
});

const send = (path: string, init: RequestInit = {}) =>
  handle(new Request(path.startsWith("http") ? path : `${ORIGIN}${path}`, init));
const post = (path: string, body: object, cookie = "") =>
  send(path, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
const form = async (path: string, fields: Record<string, string>, headers = {}) => {
  const res = await send(path, { method: "POST", headers, body: new URLSearchParams(fields) });
  return { status: res.status, body: await res.json() };
};
const signIn = async (name: string) => {
  const res = await post("/api/login", { email: `${name}@acme.test` });
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
};
const register = async (redirect_uris = [CALLBACK]) =>
  (await post("/oauth/register", { client_name: "Claude", redirect_uris })).json();

const ask = (client_id: string, changes: Partial<Record<keyof AuthorizeRequest, string>> = {}) => ({
  ...{ response_type: "code", client_id, redirect_uri: CALLBACK, state: "s&1" },
  ...{ code_challenge: challengeOf(VERIFIER), code_challenge_method: "S256" },
  resource: `${ORIGIN}/mcp`,
  ...changes,
});
const ANSWER = {
  approve: true,
  name: "Claude",
  resources: ["vendors"],
  canPropose: true,
  days: 30,
};
/** Everything up to the code, as a browser would do it. */
async function consent(who: string, request: object, answer: object = ANSWER) {
  const res = await post("/api/oauth/decision", { request, ...answer }, await signIn(who));
  return { status: res.status, body: await res.json() };
}
const mcp = (token: string) =>
  send("/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      ...{ jsonrpc: "2.0", id: 1, method: "initialize" },
      params: {
        ...{ protocolVersion: "2025-06-18", capabilities: {} },
        clientInfo: { name: "test", version: "1" },
      },
    }),
  }).then((r) => r.status);

async function connect(who = "sam") {
  const { client_id } = await register();
  const { body } = await consent(who, ask(client_id));
  const code = new URL(body.redirect).searchParams.get("code") ?? "";
  const exchange = (changes: Record<string, string> = {}) =>
    form("/oauth/token", {
      ...{ grant_type: "authorization_code", client_id, code, redirect_uri: CALLBACK },
      ...{ code_verifier: VERIFIER, resource: `${ORIGIN}/mcp`, ...changes },
    });
  const refresh = (refresh_token: string, changes: Record<string, string> = {}) =>
    form("/oauth/token", { grant_type: "refresh_token", client_id, refresh_token, ...changes });
  return { client_id, code, exchange, refresh, redirect: body.redirect as string };
}

test("a real MCP client connects by address and becomes an ordinary agent", async () => {
  let opened: URL | undefined;
  const saved: Record<string, unknown> = {};
  const provider = {
    redirectUrl: CALLBACK,
    clientMetadata: { client_name: "Claude", redirect_uris: [CALLBACK] },
    state: () => "state-1",
    clientInformation: () => saved.client,
    saveClientInformation: (v: unknown) => {
      saved.client = v;
    },
    tokens: () => saved.tokens,
    saveTokens: (v: unknown) => {
      saved.tokens = v;
    },
    redirectToAuthorization: (url: URL) => {
      opened = url;
    },
    saveCodeVerifier: (v: string) => {
      saved.verifier = v;
    },
    codeVerifier: () => saved.verifier,
  } as unknown as OAuthClientProvider;
  const transport = () =>
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      authProvider: provider,
      fetch: ((url: string | URL, init?: RequestInit) => send(String(url), init)) as never,
    });
  const first = transport();
  await expect(new Client({ name: "x", version: "1" }).connect(first)).rejects.toThrow(
    UnauthorizedError,
  );
  expect(opened?.origin + (opened?.pathname ?? "")).toBe(`${ORIGIN}/oauth/authorize`);

  const cookie = await signIn("sam");
  const details = await send(`/api/oauth/request${opened?.search}`, { headers: { cookie } });
  expect(await details.json()).toEqual({
    client: { name: "Claude", site: null, redirectHost: "claude.example", local: false },
    wantsToPropose: true,
    resources: [
      { name: "invoices", label: "Invoices" },
      { name: "vendors", label: "Vendors" },
    ],
  });
  const request = Object.fromEntries(opened?.searchParams ?? []);
  const { body } = await consent("sam", request);
  const back = new URL(body.redirect);
  expect(back.searchParams.get("iss")).toBe(ORIGIN);
  expect(back.searchParams.get("state")).toBe("state-1");
  await first.finishAuth(back.searchParams);

  const client = new Client({ name: "x", version: "1" });
  await client.connect(transport());
  const names = (await client.listTools()).tools.map((x) => x.name);
  expect(names).toContain("propose_vendors_edit");
  expect(names.some((n) => n.includes("invoices"))).toBe(false);
  const got = await client.callTool({ name: "get_vendors", arguments: { id: "1" } });
  expect(JSON.stringify(got)).toContain("••••••");
  await client.close();

  const [agent] = await t.kernel.store.agents.ownedBy(t.sam);
  expect(agent).toMatchObject({ name: "Claude", site: "claude.example", resources: ["vendors"] });
  const token = (saved.tokens as { access_token: string }).access_token;
  expect(await mcp(token)).toBe(200);
  expect(await t.kernel.store.agents.revoke(t.sam, agent?.id ?? "")).toBe(true);
  expect(await mcp(token)).toBe(401);
});

test("discovery describes this server, and /mcp points to it", async () => {
  const res = await send("/mcp", { method: "POST" });
  const url = /resource_metadata="([^"]+)"/.exec(res.headers.get("www-authenticate") ?? "")?.[1];
  const resource = await (await send(url ?? "")).json();
  expect(resource).toMatchObject({
    ...{ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] },
  });
  const server = await (await send("/.well-known/oauth-authorization-server")).json();
  expect(server).toMatchObject({
    issuer: ORIGIN,
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
});

describe("the consent screen", () => {
  test("refuses anything that isn't exactly what the program registered", async () => {
    const { client_id } = await register();
    const cookie = await signIn("sam");
    const status = async (request: object) => {
      const query = new URLSearchParams(request as Record<string, string>);
      const res = await send(`/api/oauth/request?${query}`, { headers: { cookie } });
      const decided = await consent("sam", request);
      expect(decided.status).toBe(res.status);
      expect(decided.body.redirect === undefined).toBe(res.status !== 200);
      return res.status;
    };
    expect(await status(ask(client_id))).toBe(200);
    const refused = [
      ask("ucc_unknown"),
      ask(client_id, { redirect_uri: `${CALLBACK}/` }),
      ask(client_id, { redirect_uri: `${CALLBACK}?x=1` }),
      ask(client_id, { redirect_uri: "https://claude.example:8443/api/callback" }),
      ask(client_id, { redirect_uri: "https://evil.example/api/callback" }),
      ask(client_id, { resource: "https://other.example/mcp" }),
      ask(client_id, { resource: `${ORIGIN}/other` }),
      ask(client_id, { code_challenge_method: "plain" }),
      ask(client_id, { code_challenge: "short" }),
      ask(client_id, { response_type: "token" }),
    ];
    for (const request of refused) expect(await status(request)).toBe(422);
    for (const missing of ["code_challenge", "code_challenge_method", "resource"] as const) {
      const { [missing]: _, ...request } = ask(client_id);
      expect(await status(request)).toBe(422);
    }
  });

  test("needs a signed-in person on this site", async () => {
    const { client_id } = await register();
    const body = { request: ask(client_id), ...ANSWER };
    expect((await post("/api/oauth/decision", body)).status).toBe(401);
    const res = await send("/api/oauth/decision", {
      method: "POST",
      headers: {
        ...{ Origin: "https://evil.example", "Content-Type": "application/json" },
        cookie: await signIn("sam"),
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(403);
  });

  test("can only give what the person has, and tells the program about a no", async () => {
    const { client_id } = await register();
    const many = await consent("sam", ask(client_id), { ...ANSWER, resources: ["payroll"] });
    expect(many.status).toBe(404);
    const none = await consent("sam", ask(client_id), { ...ANSWER, resources: [] });
    expect(none.status).toBe(422);
    const long = await consent("sam", ask(client_id), { ...ANSWER, days: 365 });
    expect(long.status).toBe(422);
    const { body } = await consent("sam", ask(client_id), { approve: false });
    const back = new URL(body.redirect).searchParams;
    expect(Object.fromEntries(back)).toEqual({ error: "access_denied", state: "s&1", iss: ORIGIN });
  });

  test("a program on the person's own machine may use any port, but nothing else may differ", async () => {
    const { client_id } = await register(["http://127.0.0.1/callback"]);
    const go = async (redirect_uri: string) =>
      (await consent("sam", ask(client_id, { redirect_uri }))).status;
    expect(await go("http://127.0.0.1:53682/callback")).toBe(200);
    expect(await go("http://127.0.0.1:53682/other")).toBe(422);
    expect(await go("http://localhost:53682/callback")).toBe(422);
    expect(await go("http://127.0.0.1.evil.example/callback")).toBe(422);
  });
});

test("registration only accepts safe redirect addresses", async () => {
  const bad = [
    ...["http://evil.example/cb", "javascript:alert(1)", "https://a.example/#x", "app://cb"],
    ...["https://user:pass@a.example/cb", "not a url", "https://a.example/ b"],
  ];
  for (const uri of bad) {
    const res = await post("/oauth/register", { redirect_uris: [CALLBACK, uri] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_redirect_uri");
  }
  expect((await post("/oauth/register", {})).status).toBe(400);
});

describe("tokens", () => {
  test("need the right verifier, program and redirect address", async () => {
    const wrongs: Record<string, string>[] = [
      { code_verifier: "w".repeat(43) },
      { redirect_uri: "https://claude.example/other" },
      { client_id: "ucc_other" },
      { code: "nope" },
    ];
    for (const wrong of wrongs) {
      const { exchange } = await connect();
      expect(await exchange(wrong)).toMatchObject({
        status: 400,
        body: { error: "invalid_grant" },
      });
    }
    const { exchange } = await connect();
    const other = await exchange({ resource: "https://other.example/mcp" });
    expect(other.body.error).toBe("invalid_target");
  });

  test("a code works once, and using it again ends what it gave out", async () => {
    const { exchange } = await connect();
    const { body } = await exchange();
    expect(body).toMatchObject({ token_type: "Bearer", expires_in: 900, scope: "read propose" });
    expect(await mcp(body.access_token)).toBe(200);
    expect((await exchange()).body.error).toBe("invalid_grant");
    expect(await mcp(body.access_token)).toBe(401);
  });

  test("codes and access tokens expire", async () => {
    const late = await connect();
    await t.systemPg.exec("UPDATE unchained.oauth_codes SET expires_at = now() - interval '1s'");
    expect((await late.exchange()).body.error).toBe("invalid_grant");
    const { exchange, refresh } = await connect();
    const { body } = await exchange();
    await t.systemPg.exec(
      "UPDATE unchained.oauth_tokens SET expires_at = now() - interval '1s' WHERE kind = 'access'",
    );
    expect(await mcp(body.access_token)).toBe(401);
    expect((await refresh(body.refresh_token)).status).toBe(200);
  });

  test("refresh tokens rotate, and a stolen one ends the connection for both", async () => {
    const { exchange, refresh } = await connect();
    const first = (await exchange()).body;
    const foreign = await refresh(first.refresh_token, { client_id: "ucc_other" });
    expect(foreign.body.error).toBe("invalid_grant");
    const second = (await refresh(first.refresh_token)).body;
    expect(await mcp(first.access_token)).toBe(401);
    expect(await mcp(second.access_token)).toBe(200);

    expect((await refresh(first.refresh_token)).body.error).toBe("invalid_grant");
    expect(await mcp(second.access_token)).toBe(401);
    expect((await refresh(second.refresh_token)).body.error).toBe("invalid_grant");
    const [entry] = await t.audit();
    expect(entry).toMatchObject({ kind: "agent_revoked", actor: { kind: "agent" } });
    expect(entry?.detail).toContain("stolen");
  });

  test("two refreshes at the same moment can't both succeed", async () => {
    const { exchange, refresh } = await connect();
    const { body } = await exchange();
    const both = await Promise.all([0, 1].map(() => refresh(body.refresh_token)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  test("stop working with the person's account, and are bound to this server", async () => {
    const { exchange, refresh } = await connect();
    const { body } = await exchange();
    const { agents, people } = t.kernel.store;
    expect(await agents.byToken(body.access_token, `${ORIGIN}/mcp`)).not.toBeNull();
    expect(await agents.byToken(body.access_token, "https://other.example/mcp")).toBeNull();
    expect(await agents.byToken(body.access_token)).toBeNull();
    // A refresh token is not an access token.
    expect(await mcp(body.refresh_token)).toBe(401);
    await people.setActive("sam@acme.test", false);
    expect(await mcp(body.access_token)).toBe(401);
    expect((await refresh(body.refresh_token)).body.error).toBe("invalid_grant");
    await people.setActive("sam@acme.test", true);
  });

  test("the program can sign out, but only itself", async () => {
    const { client_id, exchange } = await connect();
    const { body } = await exchange();
    const token = body.refresh_token;
    expect((await form("/oauth/revoke", { token, client_id: "ucc_other" })).status).toBe(200);
    expect(await mcp(body.access_token)).toBe(200);
    expect((await form("/oauth/revoke", { token, client_id })).status).toBe(200);
    expect(await mcp(body.access_token)).toBe(401);
  });

  test("never appear in the database, and strange requests are refused", async () => {
    const { exchange, code, client_id } = await connect();
    const { body } = await exchange();
    const dump = JSON.stringify(
      await Promise.all(
        ["oauth_tokens", "oauth_codes", "agents", "audit"].map((name) =>
          t.systemPg.query(`SELECT * FROM unchained.${name}`),
        ),
      ),
    );
    for (const secret of [code, body.access_token, body.refresh_token]) {
      expect(dump).not.toContain(secret);
    }
    const twice = await send("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=refresh_token&client_id=${client_id}&client_id=x`,
    });
    expect((await twice.json()).error).toBe("invalid_request");
    const basic = await form("/oauth/token", { client_id }, { Authorization: "Basic eDp5" });
    expect(basic).toMatchObject({ status: 401, body: { error: "invalid_client" } });
    const password = await form("/oauth/token", { client_id, grant_type: "password" });
    expect(password.body.error).toBe("unsupported_grant_type");
  });
});

describe("programs identified by a web address", () => {
  const ID = "https://app.example.com/mcp/client.json";
  const document = { client_id: ID, client_name: "Example", redirect_uris: [CALLBACK] };
  const loader = (body: unknown, more: Partial<Fetched> = {}) => {
    const calls: string[] = [];
    const fetched = new ClientMetadataLoader(async (url) => {
      calls.push(url.href);
      const text = typeof body === "string" ? body : JSON.stringify(body);
      return { status: 200, body: text, cacheControl: "", ...more };
    });
    return { calls, loader: fetched };
  };

  test("connect without registering, and their description is remembered for a while", async () => {
    const { calls, loader: l } = loader(document);
    const oauth = new OAuth(t.kernel, l);
    const request = ask(ID) as AuthorizeRequest;
    const shown = await oauth.describe(ORIGIN, t.sam, request);
    expect(shown.client).toMatchObject({ name: "Example", site: "app.example.com" });
    const answer = { ...ANSWER, approve: true as const };
    const back = new URL(await oauth.decide(ORIGIN, t.sam, request, answer));
    const code = back.searchParams.get("code") ?? "";
    const fields = { grant_type: "authorization_code", client_id: ID, code };
    const more = { redirect_uri: CALLBACK, code_verifier: VERIFIER };
    expect((await form("/oauth/token", { ...fields, ...more })).status).toBe(200);
    expect(calls).toEqual([ID]);
    const wrong = { ...request, redirect_uri: "https://evil.example/cb" };
    await expect(oauth.describe(ORIGIN, t.sam, wrong)).rejects.toMatchObject({ code: "invalid" });
  });

  test("are refused when their description is wrong, and errors aren't remembered", async () => {
    for (const body of [
      "not json",
      { ...document, client_id: `${ID}?x` },
      { ...document, redirect_uris: [] },
      { ...document, client_name: undefined },
      { ...document, token_endpoint_auth_method: "client_secret_basic" },
      { ...document, grant_types: ["client_credentials"] },
    ]) {
      await expect(loader(body).loader.load(ID)).rejects.toMatchObject({ code: "invalid" });
    }
    const down = loader(document, { status: 302 });
    await expect(down.loader.load(ID)).rejects.toMatchObject({ code: "invalid" });
    await expect(down.loader.load(ID)).rejects.toMatchObject({ code: "invalid" });
    expect(down.calls).toHaveLength(2);
  });

  test("can't be used to reach internal addresses", async () => {
    for (const ip of [
      ...["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1"],
      ...["0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fc00::1", "::ffff:127.0.0.1"],
      ...["2001:db8::1", "2002:7f00:1::", "64:ff9b::7f00:1", "not an address"],
    ]) {
      expect([ip, isPublic(ip)]).toEqual([ip, false]);
    }
    for (const ip of ["93.184.215.14", "2606:4700::6810:84e5"]) expect(isPublic(ip)).toBe(true);
    for (const id of [
      ...["http://app.example.com/c.json", "https://app.example.com", "https://app.example.com/"],
      ...["https://127.0.0.1/c", "https://[::1]/c", "https://2130706433/c", "https://0x7f.1/c"],
      ...["https://u:p@app.example.com/c", "https://app.example.com/c#x"],
      ...["https://app.example.com/a/../c", "https://APP.example.com/c", "file:///etc/passwd"],
    ]) {
      expect([id, isMetadataUrl(id)]).toEqual([id, false]);
    }
    expect(isMetadataUrl(ID)).toBe(true);
    // The real loader, with a name that always points to this machine.
    await expect(
      new ClientMetadataLoader().load("https://localhost/client.json"),
    ).rejects.toMatchObject({ code: "invalid" });
  });
});

test("isn't offered over plain http on a network", async () => {
  const origin = "http://tools.acme.test";
  const exposed = createHandler(t.kernel, {
    ...{ auth: { mode: "custom", authenticate: () => null }, origin, assets: new Map() },
  });
  const res = await exposed(new Request(`${origin}/.well-known/oauth-authorization-server`));
  expect(res.status).toBe(404);
});

describe("registrations nobody uses", () => {
  const oauth = () => t.kernel.store.oauth;
  const flood = async (count: number) => {
    for (let i = 0; i < count; i++) await oauth().register(`Spam ${i}`, [CALLBACK]);
  };
  const waiting = async () => {
    const r = await t.systemPg.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM unchained.oauth_clients",
    );
    return r.rows[0]?.n ?? 0;
  };

  test("can't keep anyone else from connecting", async () => {
    const connected = await connect("priya");
    expect((await connected.exchange()).status).toBe(200);
    const open = (await register()).client_id;
    // Someone is looking at the consent screen of this one.
    const query = new URLSearchParams(ask(open));
    const cookie = await signIn("priya");
    expect((await send(`/api/oauth/request?${query}`, { headers: { cookie } })).status).toBe(200);

    await flood(1100);
    expect(await waiting()).toBeLessThanOrEqual(1100);
    const { client_id } = await register();
    expect(client_id).toBeString();
    expect(await oauth().client(client_id)).not.toBeNull();
    expect(await oauth().client(open)).not.toBeNull();
    expect(await oauth().client(connected.client_id)).not.toBeNull();
  }, 30_000);

  test("are forgotten after a day, but never those that are connected", async () => {
    const connected = await connect("priya");
    await connected.exchange();
    await t.systemPg.exec(`UPDATE unchained.oauth_clients
      SET created_at = created_at - interval '25 hours', seen_at = seen_at - interval '25 hours'`);
    const unused = (await register()).client_id;
    expect(await oauth().client(connected.client_id)).not.toBeNull();
    expect(await oauth().client(unused)).not.toBeNull();
    const spam = await t.systemPg.query(
      "SELECT 1 FROM unchained.oauth_clients WHERE name LIKE 'Spam%'",
    );
    expect(spam.rows).toHaveLength(0);
  });
});

test("a code approved earlier is worthless once access or two-factor was taken away", async () => {
  const reset = await connect();
  await t.system.write((tx) => t.kernel.store.agents.forgetMfa(tx, t.sam.id));
  expect((await reset.exchange()).status).toBe(400);

  const left = await connect();
  await t.kernel.store.people.setActive("sam@acme.test", false);
  await t.kernel.store.people.setActive("sam@acme.test", true);
  expect((await left.exchange()).status).toBe(400);
  expect((await (await connect()).exchange()).status).toBe(200);
});
