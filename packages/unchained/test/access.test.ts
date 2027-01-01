import { beforeEach, describe, expect, test } from "bun:test";
import type { Human } from "../src/core/define.ts";
import { pglite } from "../src/db/postgres/pglite.ts";
import { emptyDatabase } from "./empty-database.ts";
import { setup } from "./setup.ts";

const REASON = "Covering for Priya this week";
/** Shared, because these tests are about people, not the company's data. */
const company = pglite(await emptyDatabase());
let t: Awaited<ReturnType<typeof setup>>;
let ana: Human;
beforeEach(async () => {
  t = await setup(undefined, company);
  ana = (await t.kernel.store.people.byEmail("ana@acme.test")) as Human;
});
const now = async (h: Human) => (await t.kernel.store.people.byId(h.id)) as Human;
const ask = async (hours?: number, role = "finance") =>
  (await t.kernel.roleRequests.create(t.sam, { role, reason: REASON, hours })).id;

describe("asking for a role", () => {
  test("an approval gives it, with both reasons in the log", async () => {
    const id = await ask();
    expect((await now(t.sam)).roles).toEqual(["support"]);
    await t.kernel.roleRequests.decide(ana, id, true, "Agreed with their manager");
    expect((await now(t.sam)).roles).toEqual(["finance", "support"]);
    const log = (await t.audit()).filter((e) => e.kind.startsWith("access_"));
    expect(log.map((e) => [e.kind, e.reason])).toEqual([
      ["access_approved", "Agreed with their manager"],
      ["access_requested", REASON],
    ]);
    expect(log[0]?.subject?.id).toBe(t.sam.id);
  });

  test("a rejection is final and needs a reason", async () => {
    const id = await ask();
    await expect(t.kernel.roleRequests.decide(ana, id, false, "no")).rejects.toThrow("reason");
    await t.kernel.roleRequests.decide(ana, id, false, "Not needed for this task");
    await expect(t.kernel.roleRequests.decide(ana, id, true, REASON)).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await now(t.sam)).roles).toEqual(["support"]);
  });

  test("nobody decides their own request, and only admins decide", async () => {
    const own = (await t.kernel.roleRequests.create(ana, { role: "finance", reason: REASON })).id;
    await expect(t.kernel.roleRequests.decide(ana, own, true, REASON)).rejects.toThrow(
      "Another admin",
    );
    const id = await ask();
    for (const h of [t.sam, t.lena]) {
      await expect(t.kernel.roleRequests.decide(h, id, true, REASON)).rejects.toMatchObject({
        code: "forbidden",
      });
    }
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", actor: { name: "Lena Fischer" } });
    expect((await now(ana)).roles).toEqual(["admin"]);
  });

  test("two decisions at once give the role once", async () => {
    await t.kernel.people.setRoles(ana, t.lena.id, ["admin"], t.lena.roles, REASON);
    const id = await ask(4);
    const results = await Promise.allSettled(
      [ana, await now(t.lena)].map((h) => t.kernel.roleRequests.decide(h, id, true, REASON)),
    );
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await t.kernel.store.grants.ofPerson(t.sam.id)).toHaveLength(1);
  });

  test("refuses unknown, held and repeated roles, and impossible durations", async () => {
    await expect(ask(undefined, "root")).rejects.toThrow('no role "root"');
    await expect(ask(undefined, "support")).rejects.toMatchObject({ code: "conflict" });
    for (const hours of [0, -1, 1.5, 100_000]) {
      await expect(ask(hours)).rejects.toMatchObject({ code: "invalid" });
    }
    await ask();
    await expect(ask()).rejects.toThrow("already asked");
  });

  test("people see and cancel only their own requests", async () => {
    const id = await ask();
    expect((await t.kernel.roleRequests.list(t.priya)).requests).toEqual([]);
    await expect(t.kernel.roleRequests.cancel(t.priya, id)).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await t.kernel.roleRequests.list(ana)).requests[0]).toMatchObject({ canDecide: true });
    await t.kernel.roleRequests.cancel(t.sam, id);
    await expect(t.kernel.roleRequests.decide(ana, id, true, REASON)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  test("is off when the app has no admins", async () => {
    t = await setup(({ admins: _, ...def }) => def, company);
    await expect(ask()).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("temporary roles", () => {
  test("stop working on time without anything running", async () => {
    await t.kernel.roleRequests.decide(ana, await ask(2), true, REASON);
    const { token } = await t.agent(t.sam);
    const sam = await now(t.sam);
    expect(sam.roles).toEqual(["finance", "support"]);
    expect((await t.kernel.roleRequests.list(sam)).temporary[0]?.role).toBe("finance");
    await t.systemPg.exec("UPDATE unchained.role_grants SET expires_at = now()");
    expect((await now(t.sam)).roles).toEqual(["support"]);
    expect((await t.kernel.store.agents.byToken(token))?.owner.roles).toEqual(["support"]);
    await ask(2); // And can be asked for again.
  });

  test("end early when an admin says so, or with the lasting role", async () => {
    await t.kernel.roleRequests.decide(ana, await ask(2), true, REASON);
    const person = async () =>
      (await t.kernel.people.list(ana)).people.find((p) => p.id === t.sam.id);
    const grant = (await person())?.temporary[0]?.id as string;
    await expect(
      t.kernel.people.endTemporary(ana, t.priya.id, grant, REASON),
    ).rejects.toMatchObject({ code: "not_found" });
    await t.kernel.people.endTemporary(ana, t.sam.id, grant, REASON);
    expect((await now(t.sam)).roles).toEqual(["support"]);

    await t.kernel.roleRequests.decide(ana, await ask(2), true, REASON);
    await t.kernel.people.setRoles(ana, t.sam.id, ["support", "finance"], ["support"], REASON);
    await t.kernel.people.setRoles(ana, t.sam.id, ["support"], ["support", "finance"], REASON);
    expect((await now(t.sam)).roles).toEqual(["support"]);
  });
});

describe("unused access", () => {
  const unused = async () =>
    (await t.kernel.people.unused(ana, 30)).map((u) => `${u.person.name}: ${u.role}`);
  const age = () =>
    t.systemPg.exec(`UPDATE unchained.role_use SET since = now() - interval '60 days',
      used_at = used_at - interval '60 days'`);
  /** Use is saved in the background, so give it a moment. */
  const saved = () => Bun.sleep(50);

  test("lists roles nobody used, and real use takes them off", async () => {
    expect(await unused()).toEqual([]);
    await age();
    expect(await unused()).toContain("Sam Okafor: support");
    await t.kernel.records.list(t.sam, "vendors");
    await saved();
    expect(await unused()).not.toContain("Sam Okafor: support");
    // Lena read something too, but "finance" was enough for that.
    await t.kernel.records.list(t.lena, "vendors");
    await saved();
    const list = await unused();
    expect(list).not.toContain("Lena Fischer: finance");
    expect(list).toContain("Lena Fischer: finance_lead");
  });

  test("writes once per role and day, not once per request", async () => {
    await t.kernel.records.list(t.sam, "vendors");
    await saved();
    await t.systemPg.exec("UPDATE unchained.role_use SET used_at = NULL");
    await t.kernel.records.list(t.sam, "vendors");
    await saved();
    const { rows } = await t.systemPg.query(
      "SELECT 1 FROM unchained.role_use WHERE used_at IS NOT NULL AND role = 'support'",
    );
    expect(rows).toEqual([]);
  });

  test("a role given yesterday isn't reported", async () => {
    await age();
    await t.kernel.roleRequests.decide(ana, await ask(), true, REASON);
    expect(await unused()).not.toContain("Sam Okafor: finance");
  });
});
