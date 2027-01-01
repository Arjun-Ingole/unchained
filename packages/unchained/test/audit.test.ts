import { describe, expect, test } from "bun:test";
import { opsApp } from "../../../examples/ops/app.ts";
import { Kernel } from "../src/index.ts";
import { createHandler } from "../src/server/index.ts";
import type { AuditEvent, Checkpoint } from "../src/store/audit.ts";
import { ORIGIN, SECRET, setup } from "./setup.ts";

test("the audit log can't be changed, and tampering around that is detected", async () => {
  const t = await setup();
  // Setting up the app logs entries of its own.
  const { entries } = await t.kernel.verifyAudit(t.lena);
  for (let i = 0; i < 4; i++) await t.kernel.records.get(t.priya, "vendors", String(i + 1));
  expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({ ok: true, entries: entries + 4 });
  await expect(t.kernel.auditLog(t.sam)).rejects.toMatchObject({ code: "forbidden" });

  await expect(t.systemPg.exec("DELETE FROM unchained.audit")).rejects.toThrow(/append-only/);
  await expect(t.systemPg.exec("UPDATE unchained.audit SET body = '{}'")).rejects.toThrow(
    /append-only/,
  );

  // A database admin who switches the trigger off can still not fix up the hashes.
  await t.systemPg.exec(`ALTER TABLE unchained.audit DISABLE TRIGGER audit_append_only;
    UPDATE unchained.audit SET body = replace(body, 'Priya', 'Sam') WHERE seq = ${entries + 3}`);
  expect(await t.kernel.verifyAudit(t.lena)).toEqual({
    ...{ ok: false, entries: entries + 2, brokenAt: entries + 3 },
  });
});

test("row scopes limit both reads and changes", async () => {
  const t = await setup((def) => ({
    ...def,
    resources: {
      ...def.resources,
      vendors: {
        ...(def.resources.vendors as never as object),
        scope: (h: { roles: string[] }) => (h.roles.includes("finance") ? {} : { country: "GB" }),
      } as never,
    },
  }));
  const mine = await t.kernel.records.list(t.sam, "vendors");
  expect(mine.rows.map((r) => r.values.country)).toEqual(["GB", "GB", "GB"]);
  await expect(t.kernel.records.get(t.sam, "vendors", "1")).rejects.toMatchObject({
    code: "not_found",
  });
  const { version } = await t.kernel.records.get(t.priya, "vendors", "1");
  await expect(
    t.kernel.actions.run(t.sam, "vendors", "1", "edit", {
      input: { country: "GB" },
      reason: "Trying to reach outside my scope",
      version,
    }),
  ).rejects.toMatchObject({ code: "not_found" });
});

test("a wrong definition stops the app from starting", async () => {
  const broken = (change: object) =>
    setup((def) => ({
      ...def,
      resources: { vendors: { ...(def.resources.vendors as object), ...change } as never },
    }));
  await expect(broken({ columns: ["nmae"] })).rejects.toThrow('column "nmae" does not exist');
  await expect(broken({ search: ["bank_account"] })).rejects.toThrow("sensitive column");
  await expect(broken({ table: "vendorz" })).rejects.toThrow("does not exist");
}, 30_000);

const event = (record: string): AuditEvent => ({
  ...{ kind: "read", resource: "vendors", record },
  actor: { kind: "human", id: "u1", name: "Test" },
});

describe("anchoring", () => {
  /** Keeps checkpoints in memory, standing in for storage the database's admins can't reach. */
  const memory = () => {
    const saved: Checkpoint[] = [];
    const anchor = {
      saved,
      save: async (c: Checkpoint) => void saved.push(c),
      latest: async () => saved.at(-1) ?? null,
    };
    return anchor;
  };
  const cut = (t: Awaited<ReturnType<typeof setup>>, from: number) =>
    t.systemPg.exec(`ALTER TABLE unchained.audit DISABLE TRIGGER audit_append_only;
      DELETE FROM unchained.audit WHERE seq >= ${from};
      ALTER TABLE unchained.audit ENABLE TRIGGER audit_append_only`);

  test("a cut-off end is found, even after new entries hide the gap", async () => {
    const anchor = memory();
    const t = await setup((d) => d, undefined, { anchor });
    expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({ ok: true, anchor: "empty" });
    for (let i = 0; i < 5; i++) await t.kernel.store.audit.write(event(String(i)));
    await t.kernel.anchoring.save();
    const { seq } = anchor.saved[0] as Checkpoint;
    expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({ ok: true, anchor: "checked" });

    await cut(t, seq - 1);
    expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({
      ...{ ok: false, truncated: true, entries: seq - 2, checkpoint: { seq } },
    });
    for (let i = 0; i < 5; i++) await t.kernel.store.audit.write(event("later"));
    expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({ ok: false, brokenAt: seq });
    // The proof must survive: a newer checkpoint may not replace it.
    await expect(t.kernel.anchoring.save()).rejects.toThrow("no longer contains");
    expect(anchor.saved).toHaveLength(1);
  });

  test("a forged or unreachable checkpoint is reported, not trusted", async () => {
    const anchor = memory();
    const t = await setup((d) => d, undefined, { anchor });
    await t.kernel.store.audit.write(event("1"));
    await t.kernel.anchoring.save();
    anchor.saved[0] = { ...(anchor.saved[0] as Checkpoint), seq: 99 };
    expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({ ok: false, anchor: "invalid" });
    anchor.latest = async () => {
      throw new Error("offline");
    };
    expect(await t.kernel.verifyAudit(t.lena)).toMatchObject({ ok: false, anchor: "unreachable" });
  });

  test("an auditor can keep a checkpoint themselves", async () => {
    const t = await setup();
    for (let i = 0; i < 3; i++) await t.kernel.store.audit.write(event(String(i)));
    await expect(t.kernel.auditCheckpoint(t.sam)).rejects.toMatchObject({ code: "forbidden" });
    const kept = (await t.kernel.auditCheckpoint(t.lena)) as Checkpoint;
    expect(await t.kernel.verifyAudit(t.lena, kept)).toMatchObject({ ok: true });
    await cut(t, kept.seq);
    expect(await t.kernel.verifyAudit(t.lena, kept)).toMatchObject({ ok: false, truncated: true });
  });
});

test("entries written at the same time form one unbroken chain, and none go missing", async () => {
  const t = await setup();
  const { audit } = t.kernel.store;
  const start = (await audit.verify()).entries;
  const heard: string[] = [];
  audit.on((entries) => heard.push(...entries.map((e) => e.record ?? "")));
  const ids = Array.from({ length: 500 }, (_, i) => String(i));
  await Promise.all(ids.map((id) => audit.write(event(id))));
  expect(await audit.verify()).toEqual({ ok: true, entries: start + 500 });
  expect(heard).toEqual(ids);
  // Values Postgres can't store in JSON must not fail the entry or its neighbours.
  await Promise.all([audit.write(event("a\u0000b")), audit.write(event("\ud800 \\u0000"))]);
  const [odd, nul] = await audit.list({ limit: 2 });
  expect([nul?.record, odd?.record]).toEqual(["a\ufffdb", "\ufffd \\u0000"]);
  expect(await audit.verify()).toMatchObject({ ok: true });
});

test("nothing is announced when a transaction is undone, and a bad listener is harmless", async () => {
  const t = await setup();
  const { audit } = t.kernel.store;
  const heard: string[] = [];
  audit.on(() => {
    throw new Error("listener bug");
  });
  audit.on((entries) => heard.push(...entries.map((e) => e.record ?? "")));
  const db = audit.observe(t.system);
  const undone = db.write(async (tx) => {
    await audit.append(tx, event("undone"));
    throw new Error("stop");
  });
  await expect(undone).rejects.toThrow("stop");
  await audit.write(event("kept"));
  expect(heard).toEqual(["kept"]);
});

describe("finding and exporting entries", () => {
  test("filters by person, resource, kind and date, and exports only for auditors", async () => {
    const t = await setup();
    const handle = createHandler(t.kernel, {
      ...{ auth: { mode: "dev" }, origin: ORIGIN, assets: new Map() },
    });
    const request = async (who: string, path: string, body?: object) => {
      const headers = { Origin: ORIGIN, "Content-Type": "application/json" };
      const post = (to: string, data: object, cookie = "") =>
        handle(
          new Request(`${ORIGIN}/api/${to}`, {
            ...{ method: "POST", headers: { ...headers, cookie }, body: JSON.stringify(data) },
          }),
        );
      const login = await post("login", { email: `${who}@acme.test` });
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      if (body) return post(path, body, cookie);
      return handle(new Request(`${ORIGIN}/api/${path}`, { headers: { cookie } }));
    };
    const list = async (query: string) => (await request("lena", `audit?${query}`)).json();

    const { actor } = await t.agent(t.priya, ["vendors"]);
    await t.kernel.records.list(actor, "vendors");
    await t.kernel.records.get(t.priya, "vendors", "1");
    const mine = await list(`person=${t.priya.id}&kind=read`);
    expect(mine.map((e: { actor: { kind: string } }) => e.actor.kind)).toEqual(["human", "agent"]);
    expect(await list("resource=invoices")).toEqual([]);
    expect(await list("to=2020-01-01")).toEqual([]);
    const today = new Date().toISOString().slice(0, 10);
    expect((await list(`from=${today}&to=${today}&kind=agent_created&kind=read`)).length).toBe(3);
    expect((await request("lena", "audit?from=yesterday")).status).toBe(422);
    expect((await request("sam", "audit?kind=read")).status).toBe(403);

    const options = { format: "jsonl", reason: "Yearly audit by our accountants" };
    const query = "audit/export?resource=vendors";
    expect((await request("sam", query, options)).status).toBe(403);
    expect((await request("lena", query, { format: "csv" })).status).toBe(422);
    const res = await request("lena", query, options);
    expect(res.headers.get("content-disposition")).toContain(".jsonl");
    const lines = (await res.text()).trim().split("\n");
    expect(lines.map((l) => JSON.parse(l).kind)).toEqual(["read", "read"]);
    const exports = (await t.audit()).filter((e) => e.action === "export");
    expect(exports.map((e) => e.kind)).toEqual(["exported", "denied"]);
    expect(exports[0]).toMatchObject({ reason: options.reason, actor: { name: "Lena Fischer" } });
  });

  test("spreadsheet formulas in entries are defused", async () => {
    const t = await setup();
    await t.kernel.store.audit.write({ ...event("1"), reason: '=HYPERLINK("https://evil.test")' });
    const stream = await t.kernel.exportAudit(t.lena, {}, { format: "csv", reason: SECRET });
    const csv = await new Response(stream).text();
    expect(csv).toContain("'=HYPERLINK");
  });
});

describe("one entry never costs another", () => {
  const noise = (length: number) =>
    Array.from({ length }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join("");

  test("a very long record id is stored and can be found again", async () => {
    const t = await setup();
    const { audit } = t.kernel.store;
    const long = noise(6000);
    await audit.write(event(long), event(`${long}!`));
    const found = await audit.list({ resource: "vendors", record: long, limit: 10 });
    expect(found.map((e) => e.record)).toEqual([long]);
    await audit.write({ ...event("1"), subject: { id: noise(6000), name: "Long" } });
    expect(await audit.verify()).toMatchObject({ ok: true });
  });

  test("an entry that can't be written fails alone", async () => {
    const t = await setup();
    const { audit } = t.kernel.store;
    // Stands for whatever else the database might refuse one day.
    await t.systemPg.exec(
      "ALTER TABLE unchained.audit ADD CONSTRAINT refuse CHECK (body NOT LIKE '%poison%')",
    );
    const before = (await audit.verify()).entries;
    const writes = Array.from({ length: 40 }, (_, i) =>
      audit.write(i === 17 ? event("poison") : event(`good-${i}`)),
    );
    const results = await Promise.allSettled(writes);
    expect(results.flatMap((r, i) => (r.status === "rejected" ? [i] : []))).toEqual([17]);
    expect(await audit.verify()).toEqual({ ok: true, entries: before + 39 });
  });

  test("a log from before this change keeps its entries and becomes searchable", async () => {
    const t = await setup();
    await t.kernel.store.audit.write(event("7"));
    const { audit } = (await Kernel.create(opsApp(t.company), { system: t.system, secret: SECRET }))
      .store;
    expect((await audit.list({ record: "7", limit: 5 })).length).toBe(1);
    expect(await audit.verify()).toMatchObject({ ok: true });
  });
});

test("looking for a person also finds what they approved", async () => {
  const t = await setup();
  const { rows } = await t.kernel.records.list(t.priya, "invoices", {
    filters: { status: "open", amount: { gt: "2000" } },
  });
  const inv = rows[0] as (typeof rows)[number];
  const asked = await t.kernel.actions.run(t.priya, "invoices", inv.id, "mark_paid", {
    ...{ input: { reference: "BANK-1" }, reason: "Paid by bank today", version: inv.version },
  });
  const proposal = asked.status === "pending" ? asked.proposal : "";
  await t.kernel.approvals.decide(t.lena, proposal, true);
  const endpoint = await t.kernel.endpoints.call(t.priya, "reconcile_invoices", {
    ...{ reason: "Matched with the bank statement" },
    input: {
      entries: Array.from({ length: 11 }, (_, i) => ({ invoice: `X-${i}`, reference: "BANK-1" })),
    },
  });
  // It fails, because these invoices don't exist, but the approval still has to be on record.
  const second = endpoint.status === "pending" ? endpoint.proposal : "";
  await t.kernel.approvals.decide(t.lena, second, true).catch(() => {});

  const found = await t.kernel.auditLog(t.lena, { person: t.lena.id });
  const kinds = (id: string) => found.filter((e) => e.proposal === id).map((e) => e.kind);
  expect(kinds(proposal)).toEqual(["succeeded", "started"]);
  expect(kinds(second)).toEqual(["failed", "started"]);
  expect((await t.kernel.auditLog(t.lena, { person: t.sam.id })).some((e) => e.proposal)).toBe(
    false,
  );
  // Entries from before approvers were recorded by id stay readable.
  await t.kernel.store.audit.write({ ...event("9"), approvedBy: "Lena Fischer" });
  expect((await t.audit())[0]).toMatchObject({ record: "9", approvedBy: "Lena Fischer" });
});
