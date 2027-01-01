import { beforeEach, describe, expect, test } from "bun:test";
import type { Human } from "../src/core/define.ts";
import { pglite } from "../src/db/postgres/pglite.ts";
import { createHandler } from "../src/server/index.ts";
import { browser } from "./browser.ts";
import { emptyDatabase } from "./empty-database.ts";
import { ORIGIN, setup } from "./setup.ts";

const REASON = "Moved to the finance team";
/** Shared, because these tests are about people, not the company's data. */
const company = pglite(await emptyDatabase());
let t: Awaited<ReturnType<typeof setup>>;
let ana: Human;
beforeEach(async () => {
  t = await setup(undefined, company);
  ana = (await t.kernel.store.people.byEmail("ana@acme.test")) as Human;
});
const roles = async (h: Human) => (await t.kernel.store.people.byId(h.id))?.roles;
const last = async () => (await t.audit())[0];

describe("only admins", () => {
  test("can see or change people, and attempts are recorded", async () => {
    const { people } = t.kernel;
    const attempts = [
      () => people.list(t.lena),
      () => people.unused(t.lena, 90),
      () => people.add(t.lena, { email: "x@acme.test", name: "X", roles: [] }, REASON),
      () => people.setRoles(t.lena, t.sam.id, ["finance"], ["support"], REASON),
      () => people.deactivate(t.lena, t.sam.id, REASON),
      () => people.reactivate(t.lena, t.sam.id, REASON),
      () => people.resetMfa(t.lena, t.sam.id, REASON),
      () => people.endTemporary(t.lena, t.sam.id, "x", REASON),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toMatchObject({ code: "forbidden" });
      expect(await last()).toMatchObject({ kind: "denied", actor: { name: "Lena Fischer" } });
    }
    expect(await roles(t.sam)).toEqual(["support"]);
  });

  test("and nobody when the app names no admins", async () => {
    t = await setup(({ admins: _, ...def }) => def, company);
    ana = { ...t.lena, roles: ["admin", "finance_lead"] };
    await expect(t.kernel.people.list(ana)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("adding people", () => {
  test("works once per email, with roles the app knows", async () => {
    const person = { email: "Kim@acme.test", name: "Kim Lee", roles: ["support"] };
    await t.kernel.people.add(ana, person, REASON);
    expect(await t.kernel.store.people.byEmail("kim@acme.test")).toMatchObject({ name: "Kim Lee" });
    expect(await last()).toMatchObject({
      kind: "person_added",
      subject: { name: "Kim Lee" },
      reason: REASON,
      changes: { roles: { from: [], to: ["support"] } },
    });
    await expect(t.kernel.people.add(ana, person, REASON)).rejects.toMatchObject({
      code: "conflict",
    });
    const unknown = { ...person, email: "b@acme.test", roles: ["root"] };
    await expect(t.kernel.people.add(ana, unknown, REASON)).rejects.toThrow('no role "root"');
    expect((await t.kernel.people.list(ana)).roles).toEqual([
      "admin",
      "finance",
      "finance_lead",
      "support",
    ]);
  });
});

describe("changing roles", () => {
  test("takes effect at once, with a reason and what the admin saw", async () => {
    const { people } = t.kernel;
    await expect(people.setRoles(ana, t.sam.id, ["finance"], ["support"], "x")).rejects.toThrow(
      "reason",
    );
    await expect(
      people.setRoles(ana, t.sam.id, ["finance"], ["finance"], REASON),
    ).rejects.toMatchObject({ code: "conflict" });
    await people.setRoles(ana, t.sam.id, ["finance"], ["support"], REASON);
    expect(await roles(t.sam)).toEqual(["finance"]);
    expect(await last()).toMatchObject({
      kind: "roles_changed",
      changes: { roles: { from: ["support"], to: ["finance"] } },
    });
  });

  test("agents lose what their owner loses", async () => {
    const { token } = await t.agent(t.sam);
    await t.kernel.people.setRoles(ana, t.sam.id, [], ["support"], REASON);
    const agent = await t.kernel.store.agents.byToken(token);
    expect(agent && t.kernel.access.readable(agent)).toEqual([]);
  });

  test("nobody can change themselves, not even an admin", async () => {
    for (const attempt of [
      () => t.kernel.people.setRoles(ana, ana.id, ["admin", "finance"], ["admin"], REASON),
      () => t.kernel.people.deactivate(ana, ana.id, REASON),
      () => t.kernel.people.resetMfa(ana, ana.id, REASON),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: "forbidden" });
      expect((await last())?.detail).toContain("their own access");
    }
  });

  test("two admins can't remove each other at the same moment", async () => {
    await t.kernel.people.setRoles(ana, t.sam.id, ["admin"], ["support"], REASON);
    const sam = (await t.kernel.store.people.byId(t.sam.id)) as Human;
    const results = await Promise.allSettled([
      t.kernel.people.deactivate(ana, sam.id, REASON),
      t.kernel.people.setRoles(sam, ana.id, [], ["admin"], REASON),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  test("the last lasting admin stays, even if a temporary admin tries", async () => {
    await t.kernel.store.people.change((tx) =>
      t.kernel.store.grants.add(tx, t.lena.id, "admin", 1),
    );
    const lena = (await t.kernel.store.people.byId(t.lena.id)) as Human;
    for (const attempt of [
      () => t.kernel.people.deactivate(lena, ana.id, REASON),
      () => t.kernel.people.setRoles(lena, ana.id, [], ["admin"], REASON),
    ]) {
      await expect(attempt()).rejects.toThrow("last active admin");
    }
    expect(await roles(ana)).toEqual(["admin"]);
  });
});

test("deactivating ends sessions and agents at once, and coming back doesn't revive them", async () => {
  const handle = createHandler(t.kernel, {
    auth: { mode: "dev" },
    origin: ORIGIN,
    assets: new Map(),
  });
  const b = browser(handle);
  await b.login("sam");
  const { token } = await t.agent(t.sam);
  await t.kernel.roleRequests.create(t.sam, { role: "finance", reason: REASON });
  await t.kernel.people.deactivate(ana, t.sam.id, REASON);
  expect((await b.get("/me")).status).toBe(401);
  expect((await b.login("sam")).status).toBe(401);
  expect(await t.kernel.store.agents.byToken(token)).toBeNull();
  expect((await t.kernel.roleRequests.list(ana)).requests[0]?.status).toBe("cancelled");

  await t.kernel.people.reactivate(ana, t.sam.id, REASON);
  expect((await b.get("/me")).status).toBe(401);
  expect(await t.kernel.store.agents.byToken(token)).toBeNull();
  expect(await roles(t.sam)).toEqual(["support"]);
  expect((await b.login("sam")).status).toBe(200);
});

test("code keeps updating people until an admin changes them in the app", async () => {
  const { people } = t.kernel.store;
  const sam = { email: "sam@acme.test", name: "Sam O.", roles: ["support", "finance"] };
  await people.upsert(sam);
  expect(await roles(t.sam)).toEqual(["finance", "support"]);
  await t.kernel.people.setRoles(ana, t.sam.id, ["support"], sam.roles, REASON);
  await people.upsert({ ...sam, name: "Overwritten", roles: ["finance_lead"] });
  expect(await people.byId(t.sam.id)).toMatchObject({ name: "Sam O.", roles: ["support"] });
  await t.kernel.people.deactivate(ana, t.priya.id, REASON);
  await people.upsert({ email: "priya@acme.test", name: "Priya Nair", roles: ["finance"] });
  expect(await people.byId(t.priya.id)).toBeNull();
});

test("changes made from code are in the audit log, and repeating them adds nothing", async () => {
  const { people } = t.kernel.store;
  const sam = { email: "sam@acme.test", name: "Sam Okafor", roles: ["support"] };
  const before = (await t.audit()).length;
  await people.upsert(sam);
  expect(await t.audit()).toHaveLength(before);
  await people.upsert({ ...sam, roles: ["support", "admin"] });
  expect(await last()).toMatchObject({
    kind: "roles_changed",
    actor: { kind: "app" },
    subject: { name: "Sam Okafor" },
    changes: { roles: { from: ["support"], to: ["support", "admin"] } },
  });
  await people.upsert({ ...sam, name: "Sam O.", roles: ["support", "admin"] });
  expect(await last()).toMatchObject({ kind: "person_renamed", subject: { name: "Sam O." } });
  await people.upsert({ email: "new@acme.test", name: "New Person", roles: ["admin"] });
  expect(await last()).toMatchObject({
    kind: "person_added",
    changes: { roles: { from: [], to: ["admin"] } },
  });

  const { token } = await t.agent(t.sam);
  await people.setActive("sam@acme.test", false);
  expect(await last()).toMatchObject({ kind: "person_deactivated", actor: { kind: "app" } });
  const after = (await t.audit()).length;
  await people.setActive("sam@acme.test", false);
  await people.setActive("nobody@acme.test", false);
  expect(await t.audit()).toHaveLength(after);
  // Like deactivating in the app: coming back doesn't bring agents back.
  await people.setActive("sam@acme.test", true);
  expect(await last()).toMatchObject({ kind: "person_reactivated" });
  expect(await t.kernel.store.agents.byToken(token)).toBeNull();
});
