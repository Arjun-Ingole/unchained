import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AppDef, Human, ResourceDef } from "../src/core/define.ts";
import { manifest } from "../src/core/manifest.ts";
import { action, endpoint } from "../src/index.ts";
import { createHandler } from "../src/server/index.ts";
import { browser } from "./browser.ts";
import { ORIGIN, setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

const REASON = "New supplier agreed with operations";
type Setup = Awaited<ReturnType<typeof setup>>;
const pending = (res: { status: string; proposal?: string }) => {
  if (res.status !== "pending" || !res.proposal) throw new Error("expected a request");
  return res.proposal;
};
const withVendors = (change: Partial<ResourceDef>) => (def: AppDef) => ({
  ...def,
  resources: {
    ...def.resources,
    vendors: { ...def.resources.vendors, ...change } as ResourceDef,
  },
});
const newVendor = async (t: Setup, name: string, over: object = {}) =>
  pending(
    await t.kernel.actions.create(t.priya, "vendors", { input: { name, ...over }, reason: REASON }),
  );
const person = async (t: Setup, name: string) =>
  (await t.kernel.store.people.byEmail(`${name}@acme.test`)) as Human;

describe("nobody approves their own request", () => {
  test("not through a temporary role that changes whether approval is needed", async () => {
    const t = await setup(
      withVendors({
        read: ["finance", "finance_lead", "approver"],
        scope: (h): Record<string, string> =>
          h.roles.includes("finance_lead") ? {} : { country: "US" },
        create: {
          fields: ["name", "email"],
          access: ["finance", "finance_lead"],
          approval: { by: ["approver"], when: ({ record }) => record.country !== "US" },
        },
      }),
    );
    const ana = await person(t, "ana");
    const ask = { role: "finance_lead", reason: "Covering for Lena", hours: 1 };
    const { id } = await t.kernel.roleRequests.create(t.priya, ask);
    await t.kernel.roleRequests.decide(ana, id, true, "Approved for cover");
    const priya = await person(t, "priya");
    expect(priya.roles).toContain("finance_lead");
    const body = { input: { name: "Shell Co" }, reason: REASON };
    const proposal = pending(await t.kernel.actions.create(priya, "vendors", body));
    const own = () => t.kernel.approvals.decide(priya, proposal, true);
    await expect(own()).rejects.toMatchObject({ code: "forbidden" });
    // Also not when the role ends and the condition alone would say nobody else is needed.
    await t.systemPg.exec("UPDATE unchained.role_grants SET expires_at = now()");
    await expect(
      t.kernel.approvals.decide(await person(t, "priya"), proposal, true),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(await t.count("vendors")).toBe(12);
  });

  test("not when a condition answers differently later, also through an agent", async () => {
    let needed = true;
    const approval = { by: ["finance_lead"], when: () => needed };
    const rule = { access: ["finance"], approval, agents: "propose" as const };
    const t = await setup((def) => ({
      ...withVendors({
        create: { fields: ["name"], ...rule },
        edit: { fields: ["country"], ...rule },
      })(def),
      endpoints: {
        tidy: endpoint({
          ...{ label: "Tidy", description: "Tidies.", access: ["finance"], uses: ["vendors"] },
          ...{ agents: "propose", change: { approval, basis: async () => 1 } },
          run: async () => null,
        }),
      },
    }));
    const { actor } = await t.agent(t.priya);
    const { version } = await t.kernel.records.get(t.priya, "vendors", "1");
    const waiting: string[] = [];
    for (const who of [t.priya, actor]) {
      const create = { input: { name: "Shell Co" }, reason: REASON };
      const edit = { input: { country: "CA" }, reason: REASON, version };
      waiting.push(
        pending(await t.kernel.actions.create(who, "vendors", create)),
        pending(await t.kernel.actions.run(who, "vendors", "1", "edit", edit)),
        pending(await t.kernel.endpoints.call(who, "tidy", { reason: REASON })),
      );
    }
    needed = false;
    for (const id of waiting) {
      await expect(t.kernel.approvals.decide(t.priya, id, true)).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(await t.kernel.approvals.get(t.lena, id)).toMatchObject({ canDecide: true });
    }
  });
});

describe("losing access stops what is under way", () => {
  test("an approver or requester who was deactivated or lost a role changes nothing", async () => {
    const t = await setup();
    const id = await newVendor(t, "Late Co");
    const { rows } = await t.kernel.records.list(t.lena, "invoices", {
      filters: { status: "on_hold" },
    });
    const [first, second] = rows;
    const release = (who: Human, row = first) =>
      t.kernel.actions.run(who, "invoices", row?.id ?? "", "release", {
        reason: REASON,
        version: row?.version,
      });
    // These people were looked up before they lost their access, as in a slow request.
    await t.kernel.people.deactivate(await person(t, "ana"), t.lena.id, "Left the company today");
    await expect(release(t.lena, second)).rejects.toMatchObject({ code: "forbidden" });
    for (const approve of [true, false]) {
      await expect(t.kernel.approvals.decide(t.lena, id, approve, REASON)).rejects.toMatchObject({
        code: "forbidden",
      });
    }
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", proposal: id });
    expect((await t.kernel.store.proposals.list({ id }))[0]?.status).toBe("pending");
    await t.kernel.people.setRoles(
      await person(t, "ana"),
      t.priya.id,
      ["support"],
      t.priya.roles,
      "Moves to support",
    );
    await expect(release(t.priya)).rejects.toMatchObject({ code: "forbidden" });
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", action: "release" });
    expect(await t.count("vendors")).toBe(12);
  });
});

describe("hidden values", () => {
  const bank = (def: AppDef) =>
    withVendors({
      actions: {
        change_bank: action({
          ...{ label: "Change bank", description: "Changes it.", access: ["finance"] },
          ...{ agents: "propose", approval: { by: ["finance_lead"] }, masked: ["account"] },
          input: z.object({ account: z.string().optional(), note: z.string() }),
          run: ({ input, update }) => update({ bank_account: input.account }),
        }),
      },
    })(def);

  test("an action's own masked fields are never logged, listed or taken from agents", async () => {
    const t = await setup(bank);
    const { version } = await t.kernel.records.get(t.priya, "vendors", "1");
    const change = (who: Parameters<typeof t.kernel.actions.run>[0], input: object) =>
      t.kernel.actions.run(who, "vendors", "1", "change_bank", { input, reason: REASON, version });
    const id = pending(await change(t.priya, { account: "SECRET-IBAN", note: "New bank" }));
    const [shown] = await t.kernel.approvals.list(t.lena);
    expect(shown).toMatchObject({ id, input: { account: "••••••", note: "New bank" } });
    const { actor } = await t.agent(t.priya);
    await expect(change(actor, { account: "EVIL", note: "x" })).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(await change(actor, { note: "Ask them for it" })).toMatchObject({ status: "pending" });

    // The approver has no column to be allowed for here: deciding on it is what counts.
    expect(await t.kernel.approvals.reveal(t.lena, id)).toEqual({ account: "SECRET-IBAN" });
    await expect(t.kernel.approvals.reveal(t.priya, id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await t.kernel.approvals.decide(t.lena, id, true);
    expect((await t.kernel.records.get(t.priya, "vendors", "1")).values.bank_account).toBe(
      "SECRET-IBAN",
    );
    expect(JSON.stringify(await t.audit())).not.toContain("SECRET-IBAN");
    const field = manifest(t.kernel, t.priya)
      .find((r) => r.name === "vendors")
      ?.actions.find((a) => a.key === "change_bank")?.fields[0];
    expect(field).toMatchObject({ name: "account", hidden: true });
  });

  test("a masked field that isn't there, or that agents must fill in, stops the app", async () => {
    const broken = (over: object) =>
      setup(
        withVendors({
          actions: {
            change_bank: action({
              ...{ label: "Change bank", description: "Changes it.", access: ["finance"] },
              input: z.object({ account: z.string() }),
              run: async () => {},
              ...over,
            }),
          },
        }),
      );
    await expect(broken({ masked: ["acount"] })).rejects.toThrow("isn't in the input");
    await expect(broken({ masked: ["account"], agents: "propose" })).rejects.toThrow(
      "required and sensitive",
    );
  });

  test("a masked field can't be a column that everyone sees, or the title", async () => {
    for (const field of ["name", "country"]) {
      const create = { fields: ["name", "country"], access: ["finance"], masked: [field] };
      await expect(setup(withVendors({ create }))).rejects.toThrow("a column everyone can see");
      const rename = action({
        ...{ label: "Rename", description: "Renames.", access: ["finance"], masked: [field] },
        input: z.object({ [field]: z.string() }),
        run: async () => {},
      });
      await expect(setup(withVendors({ actions: { rename } }))).rejects.toThrow(
        "a column everyone can see",
      );
    }
  });

  test("nobody may change a sensitive column they can't see, which would let them guess it", async () => {
    const edit = { fields: ["name", "bank_account"], access: ["support", "finance"] };
    await expect(setup(withVendors({ edit }))).rejects.toThrow(
      '"edit" lets support change "bank_account" without being allowed to see it',
    );
    const set_bank = action({
      ...{ label: "Set bank", description: "Sets it.", access: ["support"] },
      input: z.object({ bank_account: z.string() }),
      run: async () => {},
    });
    await expect(setup(withVendors({ actions: { set_bank } }))).rejects.toThrow('"set_bank" lets');
    await setup(withVendors({ edit: { ...edit, access: ["finance", "finance_lead"] } }));
  });

  test("showing one takes the role for that column, and every look is logged", async () => {
    const t = await setup(
      withVendors({ sensitive: { bank_account: ["finance"] }, read: ["support", "finance_lead"] }),
    );
    const visible = await setup();
    const id = await newVendor(visible, "Shell", { bank_account: "TEST-777" });
    const [listed] = await visible.kernel.approvals.list(visible.lena);
    expect(listed).toMatchObject({ canReveal: true, input: { bank_account: "••••••" } });
    const before = (await visible.audit()).length;
    expect(await visible.kernel.approvals.reveal(visible.lena, id)).toEqual({
      bank_account: "TEST-777",
    });
    const log = await visible.audit();
    expect(log).toHaveLength(before + 1);
    expect(log[0]).toMatchObject({
      ...{ kind: "read", actor: { name: "Lena Fischer" }, proposal: id },
      detail: "Saw Bank account in a request",
    });
    expect(JSON.stringify(log)).not.toContain("TEST-777");
    // Support can't see the request at all.
    await expect(visible.kernel.approvals.reveal(visible.sam, id)).rejects.toMatchObject({
      code: "not_found",
    });

    // An auditor who may see requests, but not this column.
    await t.kernel.store.people.upsert({
      ...{ email: "max@acme.test", name: "Max", roles: ["finance_lead"] },
    });
    await t.kernel.store.people.upsert({
      ...{ email: "ivy@acme.test", name: "Ivy", roles: ["support", "finance"] },
    });
    const [max, ivy] = [await person(t, "max"), await person(t, "ivy")];
    const body = { input: { name: "Shell", bank_account: "TEST-778" }, reason: REASON };
    const hidden = pending(await t.kernel.actions.create(ivy, "vendors", body));
    expect((await t.kernel.approvals.list(max))[0]).toMatchObject({ canReveal: false });
    await expect(t.kernel.approvals.reveal(max, hidden)).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});

describe("many requests", () => {
  test("copies are refused, and neither people nor agents can ask without end", async () => {
    const t = await setup();
    const { actor } = await t.agent(t.sam);
    const { rows } = await t.kernel.records.list(t.sam, "invoices", {
      filters: { status: "open" },
    });
    const hold = (note: string, reason = REASON) =>
      t.kernel.actions.run(actor, "invoices", rows[0]?.id ?? "", "hold", {
        ...{ input: { note }, reason, version: rows[0]?.version },
      });
    const both = await Promise.allSettled([hold("same"), hold("same", "Another reason for it")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    for (let i = 1; i < 100; i++) await hold(`note ${i}`);
    await expect(hold("one more")).rejects.toThrow("Too many requests");
    // Someone else's request, and the owner's own, still get through.
    const id = await newVendor(t, "Genuine");
    expect((await t.kernel.approvals.list(t.lena)).some((p) => p.id === id)).toBe(true);
    expect(await t.kernel.approvals.list(t.lena)).toHaveLength(101);
    // Deciding on the first makes room, and the same change may then be asked for again.
    const [first] = await t.kernel.store.proposals.list({ agent: actor.id });
    await t.kernel.approvals.decide(t.sam, first?.id ?? "", false, "Not needed any more");
    expect(await hold("one more")).toMatchObject({ status: "pending" });
  });

  test("waiting ones are never hidden, and decided ones come in pages", async () => {
    const t = await setup();
    const id = await newVendor(t, "Patient Co");
    await t.systemPg.query(
      `INSERT INTO unchained.proposals
         (id, resource, title, action, input, reason, requester_id, status, created_at)
       SELECT 'old-' || n, 'vendors', 'Old', 'create', '', 'x', CASE WHEN n % 2 = 0 THEN $1 ELSE $2 END,
         CASE WHEN n <= 300 THEN 'done' ELSE 'pending' END, now() + interval '1 hour'
       FROM generate_series(1, 2500) n`,
      [t.priya.id, t.sam.id],
    );
    const waiting = await t.kernel.approvals.list(t.lena);
    expect(waiting).toHaveLength(2201);
    expect(waiting.some((p) => p.id === id)).toBe(true);

    const all = async (who: Human, mine = false) => {
      const ids: string[] = [];
      for (let after: string | undefined, i = 0; i < 20; i++) {
        const page = await t.kernel.approvals.decided(who, { after, mine });
        ids.push(...page.rows.map((p) => p.id));
        if (!page.next) return ids;
        after = page.next;
      }
      throw new Error("no end");
    };
    const seen = await all(t.lena);
    expect(seen).toHaveLength(300);
    expect(new Set(seen).size).toBe(300);
    expect(await all(t.priya)).toHaveLength(150);
    expect(await all(t.lena, true)).toEqual([]);
    expect(await t.kernel.approvals.get(t.priya, "old-2")).toMatchObject({ status: "done" });
    await expect(t.kernel.approvals.get(t.priya, "old-1")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("requests that can't go on", () => {
  const holds = async (t: Setup) => {
    const { rows } = await t.kernel.records.list(t.sam, "invoices", {
      filters: { status: "open" },
    });
    const [row] = rows;
    return (who: Parameters<typeof t.kernel.actions.run>[0], note: string) =>
      t.kernel.actions.run(who, "invoices", row?.id ?? "", "hold", {
        ...{ input: { note }, reason: REASON, version: row?.version },
      });
  };

  test("end with the agent that made them, and stop counting against its owner", async () => {
    const t = await setup();
    const hold = await holds(t);
    const ended: string[] = [];
    for (let a = 0; a < 5; a++) {
      const { actor, id } = await t.agent(t.sam);
      for (let i = 0; i < 100; i++) ended.push(pending(await hold(actor, `${a}-${i}`)));
      if (a < 3) await t.kernel.store.agents.revoke(t.sam, id);
      // Nothing happens at the moment an agent expires.
      else
        await t.systemPg.query("UPDATE unchained.agents SET expires_at = now() WHERE id = $1", [
          id,
        ]);
      await expect(hold(actor, "after the end")).rejects.toMatchObject({ code: "forbidden" });
      expect((await t.audit())[0]).toMatchObject({ kind: "denied", action: "hold" });
    }
    const [revoked] = await t.kernel.store.audit.list({ kinds: ["agent_revoked"], limit: 1 });
    expect(revoked?.detail).toBe("Test agent, with 100 waiting requests");
    const { actor } = await t.agent(t.sam);
    const id = pending(await hold(actor, "fresh"));
    expect((await t.kernel.approvals.list(t.lena)).map((p) => p.id)).toEqual([id]);
    for (const old of [ended[0], ended[499]]) {
      expect(await t.kernel.approvals.get(t.lena, old ?? "")).toMatchObject({
        status: "withdrawn",
        note: expect.stringContaining("disconnected before anyone decided"),
      });
      await expect(t.kernel.approvals.decide(t.sam, old ?? "", true)).rejects.toMatchObject({
        code: "conflict",
      });
    }
  });

  test("end when their owner is deactivated, and expired ones without a new request", async () => {
    const t = await setup();
    const hold = await holds(t);
    const first = await t.agent(t.sam);
    const second = await t.agent(t.priya);
    const [a, b] = [
      pending(await hold(first.actor, "first")),
      pending(await hold(second.actor, "second")),
    ];
    await t.kernel.people.deactivate(await person(t, "ana"), t.sam.id, "Left the company today");
    expect((await t.kernel.approvals.get(t.lena, a)).status).toBe("withdrawn");
    await t.systemPg.exec("UPDATE unchained.agents SET expires_at = now()");
    await t.kernel.store.proposals.tidy();
    expect((await t.kernel.approvals.get(t.lena, b)).status).toBe("withdrawn");
  });

  test("a server that stops halfway leaves an honest answer, and nothing runs twice", async () => {
    const t = await setup();
    const [lost, slow] = [await newVendor(t, "Lost Co"), await newVendor(t, "Slow Co")];
    const { proposals } = t.kernel.store;
    for (const id of [lost, slow]) {
      await t.kernel.store.transaction((tx) => proposals.claim(tx, id, t.lena));
    }
    await proposals.tidy();
    expect((await t.kernel.approvals.get(t.priya, lost)).status).toBe("executing");
    await t.systemPg.exec(
      "UPDATE unchained.proposals SET started_at = now() - interval '16 minutes'",
    );
    await proposals.tidy();
    expect(await t.kernel.approvals.get(t.priya, lost)).toMatchObject({
      ...{ status: "unknown", decidedBy: "Lena Fischer" },
      note: expect.stringContaining("Check the record"),
    });
    expect(await t.kernel.approvals.list(t.lena)).toEqual([]);
    await expect(t.kernel.approvals.decide(t.lena, lost, true)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(await t.count("vendors")).toBe(12);
    // If it was only slow, what really happened replaces the guess.
    await t.kernel.store.transaction((tx) => proposals.finish(tx, slow, "done", { record: "3" }));
    expect(await t.kernel.approvals.get(t.priya, slow)).toMatchObject({
      ...{ status: "done", note: null, record: "3" },
    });
  });
});

test("a request that was changed in the database can't be approved", async () => {
  const t = await setup();
  const { id: agent } = await t.agent(t.priya);
  const { version } = await t.kernel.records.get(t.priya, "invoices", "1");
  const { rows } = await t.kernel.records.list(t.lena, "invoices", {
    filters: { status: "open", amount: { gt: "1100" } },
  });
  const changes = [
    `requester_id = '${t.priya.id}'`,
    `agent_id = '${agent}'`,
    "record = '1'",
    "title = 'Something harmless'",
    "reason = 'The board asked for this'",
    `version = '${version}'`,
    "action = 'release'",
    "peer = false",
  ];
  for (const [i, change] of changes.entries()) {
    const row = rows[i];
    const id = pending(
      await t.kernel.actions.run(t.lena, "invoices", row?.id ?? "", "mark_paid", {
        ...{ input: { reference: "BANK-1" }, reason: REASON, version: row?.version },
      }),
    );
    expect((await t.kernel.store.proposals.list({ id }))[0]?.input).not.toBeNull();
    await t.systemPg.exec(`UPDATE unchained.proposals SET ${change} WHERE id = '${id}'`);
    expect((await t.kernel.store.proposals.list({ id }))[0]?.input).toBeNull();
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toThrow();
  }
  expect((await t.audit()).some((e) => e.kind === "started")).toBe(false);
});

test("an approval is recorded by the approver's id, not only their name", async () => {
  const t = await setup();
  const id = await newVendor(t, "Named Co");
  await t.kernel.approvals.decide(t.lena, id, true);
  expect((await t.audit()).find((e) => e.kind === "succeeded")).toMatchObject({
    approvedBy: "Lena Fischer",
    approvedById: t.lena.id,
  });
  expect(await t.kernel.approvals.get(t.priya, id)).toMatchObject({ decidedById: t.lena.id });
  const hers = await t.kernel.store.audit.list({ person: t.lena.id, limit: 50 });
  expect(hers.some((e) => e.kind === "succeeded" && e.proposal === id)).toBe(true);
});

describe("records", () => {
  test("a version can't be used to test guesses about hidden columns", async () => {
    const t = await setup();
    const { actor } = await t.agent(t.sam);
    const [row] = (await t.kernel.records.list(actor, "vendors", { filters: { id: "1" } })).rows;
    const { rows } = {
      rows: await t.company.read((tx) =>
        tx.query<{ j: string }>("SELECT row_to_json(v)::text AS j FROM vendors v WHERE id = 1"),
      ),
    };
    const text = rows[0]?.j ?? "";
    expect(text).toContain("TEST-40210");
    for (const plain of [text, `vendors\n${text}`]) {
      for (const kind of ["md5", "sha1", "sha256", "sha512"]) {
        expect(row?.version).not.toBe(createHash(kind).update(plain).digest("hex"));
      }
    }
    const other = await setup((d) => d, t.company);
    const same = await other.kernel.records.get(other.sam, "vendors", "1");
    expect(same.version).toBe(row?.version ?? "");
    // The digest the database made must not come along under another name.
    const digest = createHash("sha256").update(text).digest("hex");
    expect(JSON.stringify(await t.kernel.records.get(actor, "vendors", "1"))).not.toContain(digest);
  });

  test("other ways to write a key are logged as the record they open", async () => {
    const t = await setup();
    for (const id of [" 1", "01", "0x1"]) await t.kernel.records.get(t.priya, "vendors", id);
    const { version } = await t.kernel.records.get(t.sam, "vendors", "1");
    const archive = t.kernel.actions.run(t.sam, "vendors", " 01", "archive", {
      ...{ reason: REASON, version },
    });
    await expect(archive).rejects.toMatchObject({ code: "forbidden" });
    const body = { input: { country: "CA" }, reason: REASON, version };
    await t.kernel.actions.run(t.sam, "vendors", "0x1", "edit", body);
    const history = await t.kernel.records.history(t.lena, "vendors", " 1");
    expect(history.map((e) => String(e.kind))).toEqual([
      ...["succeeded", "started", "denied", "read", "read", "read"],
    ]);
  });

  test("an oversized key is refused before anything is logged, and harms nobody else", async () => {
    const t = await setup();
    const sam = browser(
      createHandler(t.kernel, { auth: { mode: "dev" }, origin: ORIGIN, assets: new Map() }),
    );
    await sam.login("sam");
    const before = (await t.audit()).length;
    const long = Array.from({ length: 200 }, () => crypto.randomUUID()).join("");
    const body = { input: {}, reason: REASON, version: "x" };
    expect((await sam.post(`/r/invoices/${long}/release`, body)).status).toBe(404);
    expect((await sam.post(`/r/invoices/${long}/hold`, body)).status).toBe(404);
    expect((await sam.get(`/r/invoices/${long}`)).status).toBe(404);
    expect((await sam.get(`/r/invoices/${long}/history`)).status).toBe(404);
    const bulk = await t.kernel.actions.bulk(t.sam, "invoices", "hold", {
      records: [{ id: long, version: "x" }],
      ...{ input: { note: "Too long" }, reason: REASON },
    });
    expect(bulk.results[0]).toMatchObject({ status: "failed", code: "not_found" });
    expect(await t.audit()).toHaveLength(before);
  });

  test("a new record with an oversized key is undone", async () => {
    const t = await setup();
    await t.company.write((tx) => tx.query("CREATE TABLE codes (code text PRIMARY KEY)"));
    const s = await setup(
      (def) => ({
        ...def,
        resources: {
          ...def.resources,
          codes: {
            ...{ label: "Codes", table: "codes", title: "code", columns: ["code"] },
            ...{ read: ["support"], create: { fields: ["code"], access: ["support"] } },
          },
        },
      }),
      t.company,
    );
    const create = (code: string) =>
      s.kernel.actions.create(s.sam, "codes", { input: { code }, reason: REASON });
    await expect(create("x".repeat(3000))).rejects.toMatchObject({ code: "invalid" });
    expect(await s.count("codes")).toBe(0);
    expect(await create("ok")).toEqual({ status: "done", record: "ok" });
  });

  test("what an agent asked for is logged with its reads", async () => {
    const t = await setup();
    const { actor } = await t.agent(t.sam);
    const filters = { country: "US" };
    await t.kernel.records.list(actor, "vendors", { filters, search: "paper" });
    expect((await t.audit())[0]).toMatchObject({ input: { filters, search: "paper" } });
    await t.kernel.records.aggregate(actor, "vendors", { measure: "count", filters });
    expect((await t.audit())[0]).toMatchObject({ input: { filters } });
    // Guessing at a sensitive column is refused, so its value never gets into the log.
    const guess = { filters: { bank_account: "TEST-GUESS" } };
    await expect(t.kernel.records.list(actor, "vendors", guess)).rejects.toThrow();
    expect(JSON.stringify(await t.audit())).not.toContain("TEST-GUESS");
  });
});

test("columns that aren't listed can't be searched, sorted by or used as a title", async () => {
  const columns = ["name", "status"];
  const base = { columns, sensitive: {}, search: ["name"], create: undefined, edit: undefined };
  const sort = { column: "country", direction: "asc" } as const;
  for (const over of [{ search: ["name", "bank_account"] }, { sort }, { title: "email" }]) {
    await expect(setup(withVendors({ ...base, ...over }))).rejects.toThrow("list it in columns");
  }
});

test("forms get the right control for every kind of input", async () => {
  const t = await setup(
    withVendors({
      actions: {
        check: action({
          ...{ label: "Check", description: "Checks.", access: ["support"] },
          input: z.object({
            insured: z.boolean().nullable(),
            score: z.number().nullable().optional(),
            at: z.iso.datetime({ offset: true, local: true }),
            until: z.iso.datetime().nullable(),
            day: z.iso.date().nullable(),
            level: z.enum(["low", "high"]).nullable(),
            created_at: z.iso.datetime({ offset: true }),
            note: z.string().max(500).nullable(),
          }),
          run: async () => {},
        }),
      },
      edit: { fields: ["created_at", "country"], access: ["support"] },
    }),
  );
  const vendors = manifest(t.kernel, t.sam).find((r) => r.name === "vendors");
  const fields = (key: string) =>
    vendors?.actions.find((a) => a.key === key)?.fields.map((f) => [f.type, f.nullable, f.numeric]);
  expect(fields("check")).toEqual([
    ["boolean", true, false],
    ["number", true, true],
    ["datetime", false, false],
    ["datetime", true, false],
    ["date", true, false],
    ["enum", true, false],
    ["datetime", false, false],
    ["longtext", true, false],
  ]);
  expect(fields("edit")).toEqual([
    ["datetime", false, false],
    ["text", true, false],
  ]);
});
