import { beforeEach, describe, expect, test } from "bun:test";
import type { AppDef, Human } from "../src/core/define.ts";
import { pglite } from "../src/db/postgres/pglite.ts";
import { createHandler } from "../src/server/index.ts";
import { challengeOf } from "../src/store/oauth.ts";
import { base32, matchTotp, stepAt, totpCode } from "../src/store/totp.ts";
import { browser } from "./browser.ts";
import { emptyDatabase } from "./empty-database.ts";
import { ORIGIN, setup } from "./setup.ts";

const REASON = "Confirmed their identity on a call";
/** Shared, because these tests are about people, not the company's data. */
const company = pglite(await emptyDatabase());
let t: Awaited<ReturnType<typeof setup>>;
let open: () => ReturnType<typeof browser>;
const start = async (change?: (def: AppDef) => AppDef) => {
  t = await setup(change, company);
  const handle = createHandler(t.kernel, {
    auth: { mode: "dev" },
    origin: ORIGIN,
    assets: new Map(),
    limits: { mfa: 1000 },
  });
  open = () => browser(handle);
};
beforeEach(() => start());

/** A code for now, or for a nearby step when the current one was used already. */
const code = (secret: string, steps = 0) => totpCode(secret, stepAt(Date.now()) + steps);
const wrong = (secret: string) => {
  const near = [-2, -1, 0, 1, 2].map((n) => code(secret, n));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find(
    (c) => !near.includes(c),
  ) as string;
};
async function enrolled(name: string) {
  const b = open();
  await b.login(name);
  const { secret } = (await b.post("/mfa/setup")).body;
  const { body, status } = await b.post("/mfa/confirm", { code: code(secret, -1) });
  expect(status).toBe(200);
  return { b, secret: secret as string, recovery: body.recoveryCodes as string[] };
}

test("codes match the published test vectors, and only near their time", () => {
  const secret = base32(Buffer.from("12345678901234567890"));
  for (const [seconds, expected] of [
    [59, "287082"],
    [1111111109, "081804"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ] as const) {
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(expected);
    expect(matchTotp(secret, expected, 0, seconds * 1000)).toBe(Math.floor(seconds / 30));
    expect(matchTotp(secret, expected, 0, (seconds + 90) * 1000)).toBeNull();
  }
});

describe("setting up", () => {
  test("needs a working code, then counts for this session and ends the others", async () => {
    const other = open();
    await other.login("sam");
    const b = open();
    await b.login("sam");
    const setupRes = (await b.post("/mfa/setup")).body;
    expect(setupRes.uri).toStartWith("otpauth://totp/Acme%20Ops");
    expect((await b.get("/mfa")).body).toMatchObject({ enabled: false, passed: false });
    expect((await b.post("/mfa/confirm", { code: wrong(setupRes.secret) })).status).toBe(422);

    const before = b.jar.get("unchained_session");
    const done = await b.post("/mfa/confirm", { code: code(setupRes.secret) });
    expect(done.body.recoveryCodes).toHaveLength(10);
    expect(b.jar.get("unchained_session")).not.toBe(before);
    expect((await b.get("/me")).body.mfa).toMatchObject({ enabled: true, passed: true });
    expect((await other.get("/me")).status).toBe(401);
  });

  test("keeps secrets and recovery codes out of the database and the audit log", async () => {
    const { secret, recovery } = await enrolled("sam");
    const dump = JSON.stringify([
      (await t.systemPg.query("SELECT * FROM unchained.mfa")).rows,
      (await t.systemPg.query("SELECT * FROM unchained.mfa_recovery")).rows,
      await t.audit(),
    ]);
    for (const value of [secret, ...recovery]) expect(dump).not.toContain(value);
  });
});

describe("signing in with two-factor", () => {
  test("nothing opens until the code is right, and the session token changes", async () => {
    const { secret } = await enrolled("sam");
    const b = open();
    await b.login("sam");
    for (const path of ["/me", "/r/vendors", "/sessions", "/requests", "/access"]) {
      expect(await b.get(path)).toMatchObject({ status: 403, body: { code: "mfa_required" } });
    }
    expect((await b.get("/mfa")).body).toMatchObject({ enabled: true, missing: "code" });
    const before = b.jar.get("unchained_session") as string;
    expect((await b.post("/mfa/verify", { code: wrong(secret) })).status).toBe(422);
    expect((await b.post("/mfa/verify", { code: code(secret) })).status).toBe(200);
    expect((await b.get("/me")).status).toBe(200);
    const thief = open();
    thief.jar.set("unchained_session", before);
    expect((await thief.get("/mfa")).status).toBe(401);
  });

  test("a code can't be used twice, even at the same moment", async () => {
    const { secret } = await enrolled("sam");
    const two = [open(), open()] as const;
    for (const b of two) await b.login("sam");
    const same = code(secret);
    const results = await Promise.all(two.map((b) => b.post("/mfa/verify", { code: same })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    // An older code that was never used is refused too.
    const late = open();
    await late.login("sam");
    expect((await late.post("/mfa/verify", { code: code(secret, -1) })).status).toBe(422);
  });

  test("a recovery code works once, in any case and spacing", async () => {
    const { recovery } = await enrolled("sam");
    const typed = (recovery[0] as string).toLowerCase().replaceAll("-", " ");
    const b = open();
    await b.login("sam");
    expect((await b.post("/mfa/verify", { code: typed })).status).toBe(200);
    expect((await b.get("/mfa")).body.recoveryCodesLeft).toBe(9);
    const again = open();
    await again.login("sam");
    expect((await again.post("/mfa/verify", { code: typed })).status).toBe(422);
  });

  test("locks after five wrong codes, for longer each time, whatever process asks", async () => {
    const { secret } = await enrolled("sam");
    const b = open();
    await b.login("sam");
    const bad = { code: wrong(secret) };
    for (let i = 0; i < 4; i++) expect((await b.post("/mfa/verify", bad)).status).toBe(422);
    expect(await b.post("/mfa/verify", bad)).toMatchObject({
      status: 429,
      body: { error: expect.stringContaining("15 minutes") },
    });
    // Locked means locked: the right code doesn't help either.
    expect((await b.post("/mfa/verify", { code: code(secret) })).status).toBe(429);
    await t.systemPg.exec("UPDATE unchained.mfa SET locked_until = now() - interval '1 second'");
    expect((await b.post("/mfa/verify", bad)).body.error).toContain("30 minutes");
    await t.systemPg.exec("UPDATE unchained.mfa SET locked_until = now() - interval '1 second'");
    expect((await b.post("/mfa/verify", { code: code(secret) })).status).toBe(200);
  });
});

describe("changing or removing it", () => {
  test("needs a fresh code, not just a session", async () => {
    const { b, secret } = await enrolled("sam");
    for (const path of ["/mfa/setup", "/mfa/disable", "/mfa/recovery-codes"]) {
      expect((await b.post(path)).status).toBe(422);
      // The code from setting up was used already.
      expect((await b.post(path, { code: code(secret, -1) })).status).toBe(422);
    }
    expect((await b.get("/mfa")).body.enabled).toBe(true);
    // Starting to switch apps keeps the old one working until the new one is proved.
    const next = (await b.post("/mfa/setup", { code: code(secret) })).body.secret;
    expect((await b.post("/mfa/confirm", { code: wrong(next) })).status).toBe(422);
    expect((await b.post("/mfa/confirm", { code: code(next) })).status).toBe(200);
    expect((await b.post("/mfa/disable", { code: code(secret, 1) })).status).toBe(422);
    expect((await b.post("/mfa/disable", { code: code(next, 1) })).status).toBe(200);
    expect((await b.get("/me")).body.mfa).toMatchObject({ enabled: false, passed: false });
  });

  test("new recovery codes replace the old ones", async () => {
    const { b, secret, recovery } = await enrolled("sam");
    const res = await b.post("/mfa/recovery-codes", { code: code(secret) });
    expect(res.body.recoveryCodes).toHaveLength(10);
    const fresh = open();
    await fresh.login("sam");
    expect((await fresh.post("/mfa/verify", { code: recovery[0] })).status).toBe(422);
    expect((await fresh.post("/mfa/verify", { code: res.body.recoveryCodes[0] })).status).toBe(200);
  });

  test("an admin can reset it with a reason, and nobody else can", async () => {
    const { b, recovery } = await enrolled("sam");
    const admin = open();
    await admin.login("ana");
    const path = `/people/${t.sam.id}/reset-mfa`;
    const lena = open();
    await lena.login("lena");
    expect((await lena.post(path, { reason: REASON })).status).toBe(403);
    expect((await admin.post(path, { reason: "no" })).status).toBe(422);
    expect((await admin.post(path, { reason: REASON })).status).toBe(200);
    expect((await b.get("/me")).status).toBe(401);
    await b.login("sam");
    expect((await b.get("/mfa")).body).toMatchObject({ enabled: false, recoveryCodesLeft: 0 });
    expect((await b.post("/mfa/verify", { code: recovery[1] })).status).toBe(409);
    expect((await t.audit()).find((e) => e.kind === "mfa_reset")).toMatchObject({
      actor: { name: "Ana Ruiz" },
      subject: { name: "Sam Okafor" },
      reason: REASON,
    });
  });
});

describe("where two-factor is needed", () => {
  test("roles that need it can't do anything before setting it up", async () => {
    await start((def) => ({ ...def, requireMfa: ["finance_lead"] }));
    const b = open();
    await b.login("lena");
    expect((await b.get("/r/vendors")).body.code).toBe("mfa_required");
    expect((await b.get("/mfa")).body).toMatchObject({ required: true, missing: "setup" });
    const { secret } = (await b.post("/mfa/setup")).body;
    await b.post("/mfa/confirm", { code: code(secret) });
    expect((await b.get("/r/vendors")).status).toBe(200);
    expect((await b.post("/mfa/disable", { code: code(secret, 1) })).status).toBe(403);
    const sam = open();
    await sam.login("sam");
    expect((await sam.get("/me")).status).toBe(200);
    await expect(start((def) => ({ ...def, requireMfa: ["finance_led"] }))).rejects.toThrow(
      "finance_led",
    );
  });

  test("a protected change is refused until this session has passed it", async () => {
    await start((def) => ({
      ...def,
      resources: {
        ...def.resources,
        vendors: {
          ...(def.resources.vendors as (typeof def.resources)[string]),
          edit: { fields: ["country"], access: ["support"], mfa: true },
        },
      },
    }));
    const b = open();
    await b.login("sam");
    const change = async () => {
      const { version } = (await b.get("/r/vendors/1")).body;
      return b.post("/r/vendors/1/edit", { input: { country: "CA" }, reason: REASON, version });
    };
    expect((await change()).body.code).toBe("mfa_required");
    const { secret } = (await b.post("/mfa/setup")).body;
    await b.post("/mfa/confirm", { code: code(secret) });
    expect((await change()).status).toBe(200);
  });
});

describe("agents of people who need two-factor", () => {
  const audience = `${ORIGIN}/mcp`;
  const needed = () => start((def) => ({ ...def, requireMfa: ["finance"] }));
  const promote = async () => {
    const ana = (await t.kernel.store.people.byEmail("ana@acme.test")) as Human;
    await t.kernel.people.setRoles(ana, t.sam.id, ["support", "finance"], ["support"], REASON);
    return ana;
  };
  const connect = (owner: Human) =>
    t.kernel.createAgent(owner, {
      name: "Claude",
      resources: ["vendors"],
      canPropose: true,
      days: 1,
    });

  test("stop working unless they were connected with two-factor", async () => {
    await needed();
    const without = await connect(t.sam);
    const withMfa = await connect({ ...t.sam, mfa: true });
    const { agents } = t.kernel.store;
    expect(await agents.byToken(without.token)).not.toBeNull();
    await promote();
    expect(await agents.byToken(without.token)).toBeNull();
    // Nor can what it proposed earlier be carried out in its name.
    expect(await agents.byId(without.id)).toBeNull();
    expect((await agents.byToken(withMfa.token))?.owner.roles).toContain("finance");
    const sam = (await t.kernel.store.people.byId(t.sam.id)) as Human;
    const blocked = (await agents.ownedBy(sam)).map((a) => [a.id, a.blocked]);
    expect(Object.fromEntries(blocked)).toEqual({ [without.id]: true, [withMfa.id]: false });
  });

  test("over HTTP are told to sign in again, and a two-factor session fixes it", async () => {
    await needed();
    const b = open();
    await b.login("sam");
    const body = { name: "Claude", resources: ["vendors"], canPropose: false, days: 1 };
    const before = (await b.post("/agents", body)).body.token;
    await promote();
    const call = (token: string) =>
      b.visit("/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: "{}",
      });
    const refused = await call(before);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toContain("resource_metadata");
    const { secret } = (await b.post("/mfa/setup")).body;
    await b.post("/mfa/confirm", { code: code(secret) });
    expect((await call((await b.post("/agents", body)).body.token)).status).not.toBe(401);
  });

  test("lose that when two-factor is reset", async () => {
    await needed();
    const { token } = await connect({ ...t.sam, mfa: true });
    const ana = await promote();
    await enrolled("sam");
    expect(await t.kernel.store.agents.byToken(token)).not.toBeNull();
    await t.kernel.people.resetMfa(ana, t.sam.id, REASON);
    expect(await t.kernel.store.agents.byToken(token)).toBeNull();
  });

  test("through OAuth follow the same rule, also when they renew their access", async () => {
    await needed();
    const { oauth, agents } = t.kernel.store;
    const verifier = "v".repeat(43);
    const connected = async (mfa: boolean) => {
      const approved = {
        ...{ name: "Claude", resources: ["vendors"], canPropose: false, days: 1 },
        ...{ site: "client.test", mfa },
      };
      const flow = { clientId: `c-${mfa}`, redirectUri: "https://client.test/cb" };
      const challenge = challengeOf(verifier);
      const code = await oauth.createCode({
        ...{ ...flow, challenge, audience, userId: t.sam.id, approved },
      });
      const tokens = await oauth.redeem({ ...flow, code, verifier });
      if (!tokens) throw new Error("not connected");
      return { ...tokens, clientId: flow.clientId };
    };
    const [without, withMfa] = [await connected(false), await connected(true)];
    const ana = await promote();
    expect(await agents.byToken(without.access, audience)).toBeNull();
    expect(await oauth.refresh(without.refresh, without.clientId)).toBeNull();
    expect(await agents.byToken(withMfa.access, audience)).not.toBeNull();
    expect(await oauth.refresh(withMfa.refresh, withMfa.clientId)).not.toBeNull();
    // Being refused didn't use the token up, so it works again once the role is gone.
    await t.kernel.people.setRoles(ana, t.sam.id, ["support"], ["support", "finance"], REASON);
    expect(await oauth.refresh(without.refresh, without.clientId)).not.toBeNull();
  });

  test("in custom mode follow what the callback said about two-factor", async () => {
    await start((def) => ({ ...def, requireMfa: ["support"] }));
    let mfa = true;
    const b = browser(
      createHandler(t.kernel, {
        auth: { mode: "custom", authenticate: () => ({ email: "sam@acme.test", mfa }) },
        origin: ORIGIN,
        assets: new Map(),
      }),
    );
    const body = { name: "Claude", resources: ["vendors"], canPropose: false, days: 1 };
    const { token } = (await b.post("/agents", body)).body;
    expect(await t.kernel.store.agents.byToken(token)).not.toBeNull();
    mfa = false;
    expect((await b.post("/agents", body)).body.code).toBe("mfa_required");
  });
});
