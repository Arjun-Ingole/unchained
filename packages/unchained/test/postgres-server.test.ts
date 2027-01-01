import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { opsApp } from "../../../examples/ops/app.ts";
import type { Human } from "../src/core/define.ts";
import { type Db, Kernel, postgres } from "../src/index.ts";
import { SECRET, setup } from "./setup.ts";

/**
 * Runs against a full Postgres server, where transactions really overlap. Set TEST_POSTGRES_URL to
 * a server where databases may be created; each run makes two of its own and drops them afterwards.
 */
const url = process.env.TEST_POSTGRES_URL;
const REASON = "Confirmed with the vendor by phone";

describe.skipIf(!url)("a full Postgres server", () => {
  const id = `unchained_test_${Date.now()}`;
  const names = [`${id}_company`, `${id}_system`];
  const at = (name: string) => Object.assign(new URL(url as string), { pathname: name }).href;
  const open: Db[] = [];
  const connect = (name: string) => {
    const db = postgres(at(name));
    open.push(db);
    return db;
  };
  let t: Awaited<ReturnType<typeof setup>>;
  /** A second copy of the app on the same databases, as with two servers behind a balancer. */
  let other: Kernel;

  beforeAll(async () => {
    const admin = new SQL(url as string);
    for (const name of names) await admin.unsafe(`CREATE DATABASE ${name}`);
    await admin.close();
    const [company = "", system = ""] = names;
    t = await setup(undefined, connect(company), { system: connect(system) });
    other = await Kernel.create(opsApp(connect(company)), {
      system: connect(system),
      secret: SECRET,
    });
  }, 60_000);

  afterAll(async () => {
    for (const db of open) await db.close();
    const admin = new SQL(url as string);
    for (const name of names) await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.close();
  }, 60_000);

  const invoices = async (min: number) => {
    const { rows } = await t.kernel.records.list(t.lena, "invoices", {
      filters: { status: "open", amount: { gt: String(min) } },
      limit: 100,
    });
    return rows;
  };

  test("of many identical changes at once, exactly one wins", async () => {
    const before = await t.kernel.records.get(t.priya, "vendors", "3");
    const runs = Array.from({ length: 12 }, (_, i) =>
      (i % 2 ? t.kernel : other).actions.run(t.priya, "vendors", "3", "edit", {
        input: { country: `C${i}` },
        reason: REASON,
        version: before.version,
      }),
    );
    const results = await Promise.allSettled(runs);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "conflict" });
    }
  });

  test("two servers approving the same payment pay it once", async () => {
    const [invoice] = await invoices(1000);
    if (!invoice) throw new Error("no large open invoice");
    const paid = (await t.count("payments")) ?? 0;
    const res = await t.kernel.actions.run(t.priya, "invoices", invoice.id, "mark_paid", {
      input: { reference: "BANK-1" },
      reason: REASON,
      version: invoice.version,
    });
    const proposal = res.status === "pending" ? res.proposal : "";
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        (i % 2 ? t.kernel : other).approvals.decide(t.lena, proposal, true),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await t.count("payments")).toBe(paid + 1);
  });

  /** A new finance lead, so each round can take someone's access away. */
  let hired = 0;
  const hire = async () => {
    const email = `hire${++hired}@acme.test`;
    await t.kernel.store.people.upsert({ email, name: email, roles: ["finance", "finance_lead"] });
    return (await t.kernel.store.people.byEmail(email)) as Human;
  };
  const ana = async () => (await t.kernel.store.people.byEmail("ana@acme.test")) as Human;
  const proposed = (res: { status: string; proposal?: string }) => res.proposal ?? "";
  const edit = async (who: Parameters<Kernel["actions"]["run"]>[0], k = t.kernel) => {
    const { version } = await t.kernel.records.get(t.priya, "vendors", "5");
    const input = { country: `X${++hired}` };
    return () => k.actions.run(who, "vendors", "5", "edit", { input, reason: REASON, version });
  };
  const create = async () => {
    const input = { name: `Race ${++hired}` };
    return proposed(await t.kernel.actions.create(t.priya, "vendors", { input, reason: REASON }));
  };
  const call = async (who: Parameters<Kernel["endpoints"]["call"]>[0], k = t.kernel) => {
    const [name] = t.kernel.endpoints.callable(who).find(([, e]) => e.change) ?? [];
    const [invoice] = await invoices(0);
    const input = {
      entries: [{ invoice: String(invoice?.values.number), reference: `BANK-${++hired}` }],
    };
    return () => k.endpoints.call(who, name ?? "", { input, reason: REASON });
  };
  /** Runs `attempt` while a transaction that takes access away is saved but not yet committed. */
  async function during(take: () => Promise<unknown>, attempt: () => Promise<unknown>) {
    const ending = take();
    await Bun.sleep(60);
    const [result] = await Promise.allSettled([attempt()]);
    await ending;
    return result;
  }
  const slowly =
    (k: Kernel, fn: (tx: Parameters<Parameters<Db["write"]>[0]>[0]) => Promise<unknown>) => () =>
      k.store.people.change(async (tx) => {
        await fn(tx);
        await Bun.sleep(200);
      });
  const started = async () =>
    (await t.kernel.store.audit.list({ kinds: ["started"], limit: 1000 })).length;

  test("nothing starts or is saved while access is being taken away", async () => {
    const before = await started();
    const off = (h: Human) => slowly(other, (tx) => other.store.people.activate(tx, h.id, false));
    const demote = (h: Human) =>
      slowly(other, (tx) => other.store.people.setRoles(tx, h.id, ["support"], []));
    for (const take of [off, demote]) {
      const [approver, own, asker, caller] = [
        await hire(),
        await hire(),
        await hire(),
        await hire(),
      ];
      const id = await create();
      const attempts: [Human, () => Promise<unknown>][] = [
        [approver, () => t.kernel.approvals.decide(approver, id, true)],
        [approver, () => t.kernel.approvals.decide(approver, id, false, REASON)],
        [own, await edit(own)],
        [caller, await call(caller)],
        [
          asker,
          () =>
            t.kernel.actions.create(asker, "vendors", {
              ...{ input: { name: `Race ${++hired}` }, reason: REASON },
            }),
        ],
      ];
      for (const [who, attempt] of attempts) {
        expect(await during(take(who), attempt)).toMatchObject({
          ...{ status: "rejected", reason: { code: "forbidden" } },
        });
        await t.kernel.store.transaction(async (tx) => {
          await t.kernel.store.people.activate(tx, who.id, true);
          await t.kernel.store.people.setRoles(tx, who.id, who.roles, []);
        });
      }
      expect((await t.kernel.store.proposals.list({ id }))[0]?.status).toBe("pending");
    }
    expect(await started()).toBe(before);
  });

  test("nothing starts or is saved for an agent that is being ended", async () => {
    const before = await started();
    const end = (id: string) => () =>
      other.store.transaction(async (tx) => {
        await other.store.agents.end(tx, id, "Its program signed out.");
        await Bun.sleep(200);
      });
    const asking = await t.agent(t.priya);
    expect(await during(end(asking.id), await edit(asking.actor))).toMatchObject({
      ...{ status: "rejected", reason: { code: "forbidden" } },
    });
    const waiting = await t.agent(t.priya);
    const id = proposed(await (await edit(waiting.actor))());
    expect(
      await during(end(waiting.id), () => t.kernel.approvals.decide(t.lena, id, true)),
    ).toMatchObject({ status: "rejected", reason: { code: "conflict" } });
    expect((await t.kernel.store.proposals.list({ id }))[0]?.status).toBe("withdrawn");
    expect(await started()).toBe(before);
  });

  test("in any order, the log never shows a start after the end of access", async () => {
    const admin = await ana();
    const rounds = Array.from({ length: 40 }, async (_, i) => {
      const who = await hire();
      const { actor, id: agent } = await t.agent(who);
      const proposal = await create();
      const own = await edit(who, i % 2 ? t.kernel : other);
      const ask = await edit(actor, other);
      await Promise.allSettled([
        t.kernel.approvals.decide(who, proposal, true),
        own(),
        ask(),
        Bun.sleep(i % 8).then(() => t.kernel.store.agents.revoke(who, agent)),
        Bun.sleep(i % 11).then(() =>
          other.people.deactivate(admin, who.id, "Left the company today"),
        ),
      ]);
      return { who: who.id, agent };
    });
    const all = await Promise.all(rounds);
    const log = await t.kernel.store.audit.list({ limit: 1000 });
    for (const { who, agent } of all) {
      const end = log.find((e) => e.kind === "person_deactivated" && e.subject?.id === who);
      if (!end) throw new Error("a deactivation failed");
      const revoked = log.find((e) => e.kind === "agent_revoked" && e.actor.id === who);
      const late = log.filter(
        (e) =>
          (e.kind === "started" && e.seq > end.seq && [e.actor.id, e.approvedById].includes(who)) ||
          (e.kind === "proposed" && e.actor.id === agent && e.seq > (revoked ?? end).seq),
      );
      expect(late).toEqual([]);
    }
    // Every request that ran has an outcome, so none was left behind by a deadlock.
    const open = await t.kernel.store.proposals.list();
    expect(open.filter((p) => p.status === "executing")).toEqual([]);
  });

  test("the audit log stays one unbroken chain across servers", async () => {
    await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        (i % 2 ? t.kernel : other).store.audit.write({
          kind: "read",
          actor: { kind: "human", id: t.sam.id, name: t.sam.name },
          resource: "vendors",
          record: String(i),
        }),
      ),
    );
    const result = await t.kernel.verifyAudit(t.lena);
    expect(result).toMatchObject({ ok: true });
    expect(result.entries).toBeGreaterThanOrEqual(200);
  });

  test("both servers can start and set up their tables at the same moment", async () => {
    const [company = "", system = ""] = names;
    const start = () =>
      Kernel.create(opsApp(connect(company)), { system: connect(system), secret: SECRET });
    await Promise.all([start(), start(), start()]);
  });
});
