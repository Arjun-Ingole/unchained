import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { AppDef, Human, ResourceDef } from "../src/core/define.ts";
import { manifest } from "../src/core/manifest.ts";
import { createHandler } from "../src/server/index.ts";
import { Cipher } from "../src/store/crypto.ts";
import { ORIGIN, SECRET, setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

const REASON = "New supplier agreed with operations";
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
let n = 0;
const invoice = (over: object = {}) => ({
  number: `NEW-${++n}`,
  vendor_id: "1",
  amount: "120.50",
  currency: "USD",
  due_date: "2027-02-01",
  ...over,
});
const withVendors = (change: Partial<ResourceDef>) => (def: AppDef) => ({
  ...def,
  resources: {
    ...def.resources,
    vendors: { ...def.resources.vendors, ...change } as ResourceDef,
  },
});

describe("creating", () => {
  test("adds the record and logs who, why and every value", async () => {
    const input = invoice();
    const res = await t.kernel.actions.create(t.priya, "invoices", { input, reason: REASON });
    if (res.status !== "done" || !res.record) throw new Error("expected a record");
    const got = await t.kernel.records.get(t.priya, "invoices", res.record);
    expect(got.values).toMatchObject({ ...input, status: "open" });
    const history = await t.kernel.records.history(t.priya, "invoices", res.record);
    expect(history[0]).toMatchObject({
      kind: "succeeded",
      action: "create",
      reason: REASON,
      record: res.record,
      changes: { amount: { from: null, to: "120.50" }, status: { from: null, to: "open" } },
    });
  });

  test("refuses missing, unknown and malformed fields, and a weak reason", async () => {
    const before = await t.count("invoices");
    const bad = [
      invoice({ number: undefined }),
      invoice({ number: "" }),
      invoice({ status: "paid" }),
      invoice({ id: "999" }),
      invoice({ amount: "lots" }),
      invoice({ due_date: "2027-02-31" }),
      null,
    ];
    for (const input of bad) {
      await expect(
        t.kernel.actions.create(t.priya, "invoices", { input, reason: REASON }),
      ).rejects.toMatchObject({ code: "invalid" });
    }
    await expect(
      t.kernel.actions.create(t.priya, "invoices", { input: invoice(), reason: "no" }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      t.kernel.actions.create(t.priya, "invoices", {
        input: invoice({ number: "INV-2001" }),
        reason: REASON,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await t.count("invoices")).toBe(before);
  });

  test("refuses people without the role, and records the attempt", async () => {
    await expect(
      t.kernel.actions.create(t.sam, "invoices", { input: invoice(), reason: REASON }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", action: "create" });
    expect(manifest(t.kernel, t.sam).every((r) => r.create === null)).toBe(true);
  });

  test("needs two-factor sign-in when the definition says so", async () => {
    const m = await setup(
      withVendors({ create: { fields: ["name"], access: ["finance"], mfa: true } }),
    );
    const body = { input: { name: "Safe Co" }, reason: REASON };
    await expect(m.kernel.actions.create(m.priya, "vendors", body)).rejects.toMatchObject({
      code: "mfa_required",
    });
    expect(await m.kernel.actions.create({ ...m.priya, mfa: true }, "vendors", body)).toMatchObject(
      { status: "done" },
    );
  });
});

describe("requests to create", () => {
  const ask = async (who: Human, input: object) => {
    const res = await t.kernel.actions.create(who, "vendors", { input, reason: REASON });
    if (res.status !== "pending") throw new Error("expected a request");
    return res.proposal;
  };
  const shown = async (who: Human, id: string) =>
    (await t.kernel.approvals.list(who)).find((p) => p.id === id);

  test("have no record until approved, then point to the new one", async () => {
    const before = (await t.count("vendors")) ?? 0;
    const id = await ask(t.priya, { name: "Pinecrest Tools", bank_account: "TEST-SECRET-1" });
    expect(await shown(t.lena, id)).toMatchObject({
      record: null,
      version: null,
      title: "Pinecrest Tools",
      creates: true,
      stale: false,
      canDecide: true,
      current: {},
      input: { name: "Pinecrest Tools", bank_account: "••••••" },
    });
    await expect(t.kernel.approvals.decide(t.priya, id, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(await t.count("vendors")).toBe(before);
    const results = await Promise.allSettled([
      t.kernel.approvals.decide(t.lena, id, true),
      t.kernel.approvals.decide(t.lena, id, true),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await t.count("vendors")).toBe(before + 1);
    const done = await t.kernel.approvals.get(t.priya, id);
    expect(done?.status).toBe("done");
    const made = await t.kernel.records.get(t.priya, "vendors", done?.record ?? "");
    expect(made.values).toMatchObject({ name: "Pinecrest Tools", bank_account: "TEST-SECRET-1" });
  });

  test("keep sensitive input encrypted, and refuse input that was tampered with", async () => {
    const id = await ask(t.priya, { name: "Quiet Co", bank_account: "TEST-SECRET-2" });
    const other = await ask(t.priya, { name: "Other Co", bank_account: "TEST-SECRET-3" });
    const dump = async (table: string) =>
      JSON.stringify((await t.systemPg.query(`SELECT * FROM unchained.${table}`)).rows);
    expect(await dump("proposals")).not.toContain("TEST-SECRET");
    expect(await dump("audit")).not.toContain("TEST-SECRET");

    await t.systemPg.query(
      `UPDATE unchained.proposals SET input =
         (SELECT input FROM unchained.proposals WHERE id = $1) WHERE id = $2`,
      [other, id],
    );
    expect(await shown(t.lena, id)).toMatchObject({ readable: false, input: {} });
    await expect(t.kernel.approvals.decide(t.lena, id, true)).rejects.toMatchObject({
      code: "conflict",
    });
    await t.kernel.approvals.decide(t.lena, id, false, "This request was changed by someone");
  });

  test("an agent can ask, but not fill in sensitive fields or create directly", async () => {
    const { actor } = await t.agent(t.priya);
    const before = await t.count("vendors");
    const ok = { input: { name: "Agent Co" }, reason: REASON };
    expect(await t.kernel.actions.create(actor, "vendors", ok)).toMatchObject({
      status: "pending",
    });
    // Nobody else would have to approve an invoice this small, but an agent's always waits.
    expect(
      await t.kernel.actions.create(actor, "invoices", { input: invoice(), reason: REASON }),
    ).toMatchObject({ status: "pending" });
    await expect(
      t.kernel.actions.create(actor, "vendors", {
        input: { name: "Agent Co", bank_account: "EVIL" },
        reason: REASON,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const reader = (await t.agent(t.priya, ["vendors"], false)).actor;
    await expect(t.kernel.actions.create(reader, "vendors", ok)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(await t.count("vendors")).toBe(before);
  });
});

describe("row scope", () => {
  const scoped = () =>
    setup(
      withVendors({
        scope: (h): Record<string, string> | null =>
          h.roles.includes("finance_lead")
            ? {}
            : h.roles.includes("finance")
              ? { country: "GB" }
              : null,
        create: {
          fields: ["name", "country"],
          access: ["support", "finance"],
          approval: {
            by: ["support", "finance_lead"],
            when: ({ record }) => record.name === "Big",
          },
        },
      }),
    );

  test("nobody can create a record outside their own", async () => {
    const s = await scoped();
    const create = (who: Human, input: object) =>
      s.kernel.actions.create(who, "vendors", { input, reason: REASON });
    await expect(create(s.priya, { name: "Away", country: "US" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(create(s.priya, { name: "Away", country: null })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(create(s.sam, { name: "Nowhere" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await s.audit())[0]).toMatchObject({ kind: "denied", action: "create" });
    expect(await s.count("vendors")).toBe(12);

    // Leaving the field out fills in the only value they may use.
    const made = await create(s.priya, { name: "Home" });
    const id = made.status === "done" ? (made.record ?? "") : "";
    expect((await s.kernel.records.get(s.priya, "vendors", id)).values.country).toBe("GB");
    const form = manifest(s.kernel, s.priya).find((r) => r.name === "vendors")?.create?.fields;
    expect(form?.find((f) => f.name === "country")).toMatchObject({ preset: "GB" });
  });

  test("a trigger that moves the new record out of scope undoes it", async () => {
    const s = await scoped();
    await s.company.write(async (tx) => {
      await tx.query(`CREATE FUNCTION move() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN NEW.country := 'US'; RETURN NEW; END $$`);
      await tx.query(
        "CREATE TRIGGER move BEFORE INSERT ON vendors FOR EACH ROW EXECUTE FUNCTION move()",
      );
    });
    const body = { input: { name: "Moved" }, reason: REASON };
    await expect(s.kernel.actions.create(s.priya, "vendors", body)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(await s.count("vendors")).toBe(12);
  });

  test("an edit can't move a record out of it either", async () => {
    const s = await scoped();
    const { version } = await s.kernel.records.get(s.priya, "vendors", "3");
    const body = { input: { country: "US" }, reason: REASON, version };
    await expect(s.kernel.actions.run(s.priya, "vendors", "3", "edit", body)).rejects.toMatchObject(
      { code: "forbidden" },
    );
    expect((await s.kernel.records.get(s.priya, "vendors", "3")).values.country).toBe("GB");
  });

  test("an approver who couldn't see the new record can't see the request", async () => {
    const s = await scoped();
    const res = await s.kernel.actions.create(s.priya, "vendors", {
      input: { name: "Big" },
      reason: REASON,
    });
    const id = res.status === "pending" ? res.proposal : "";
    expect(id).not.toBe("");
    await expect(s.kernel.approvals.decide(s.sam, id, true)).rejects.toMatchObject({
      code: "not_found",
    });
    await s.kernel.approvals.decide(s.lena, id, true);
    expect(await s.count("vendors")).toBe(13);
  });
});

test("a definition that could never create a record stops the app from starting", async () => {
  const access = ["finance"];
  await expect(setup(withVendors({ create: { fields: ["country"], access } }))).rejects.toThrow(
    'create needs "name"',
  );
  await expect(setup(withVendors({ create: { fields: ["id", "name"], access } }))).rejects.toThrow(
    "set by the database",
  );
  const secret = { bank_account: [], name: [] };
  await expect(
    setup(
      withVendors({
        title: "country",
        search: [],
        sort: { column: "id", direction: "asc" },
        sensitive: secret,
        edit: undefined,
        create: { fields: ["name"], access, agents: "propose" },
      }),
    ),
  ).rejects.toThrow("agents can't use");
  await expect(setup(withVendors({ actions: { create: {} as never } }))).rejects.toThrow(
    "invalid action name",
  );
});

test("an agent can filter, summarize, follow links and propose a record over MCP", async () => {
  const handle = createHandler(t.kernel, {
    auth: { mode: "dev" },
    origin: ORIGIN,
    assets: new Map(),
  });
  const { token } = await t.agent(t.priya);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: ((url: string | URL, init?: RequestInit) => handle(new Request(url, init))) as never,
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]?.text ?? "";
    return res.isError ? { error: text } : JSON.parse(text);
  };
  const { tools } = await client.listTools();
  expect(tools.some((x) => /export|bulk/.test(x.name))).toBe(false);
  expect(JSON.stringify(tools.find((x) => x.name === "list_invoices"))).toContain(
    "vendor_id (number, id in vendors)",
  );

  const filters = { status: { in: ["open", "paid"] }, vendor_id: "2" };
  const { rows } = await call("list_invoices", { filters });
  expect(rows[0].links.vendor_id.title).toBe("Halden Cloud");
  const sum = await call("summarize", { resource: "invoices", measure: "count", filters });
  expect(sum.rows).toEqual([{ group: null, value: String(rows.length) }]);
  const guess = { bank_account: { contains: "TEST" } };
  expect((await call("list_vendors", { filters: guess })).error).toContain("Can't filter");

  const before = await t.count("invoices");
  const asked = await call("propose_invoices_create", { input: invoice(), reason: REASON });
  expect(asked.status).toBe("pending");
  expect(await t.count("invoices")).toBe(before);
  await t.kernel.approvals.decide(t.priya, asked.proposal, true);
  expect(await t.count("invoices")).toBe((before ?? 0) + 1);
  const [mine] = await call("list_my_proposals", {});
  expect(mine).toMatchObject({ status: "done", record: expect.any(String) });
  await client.close();
});

test("encrypted values open only with the same secret, purpose and owner", () => {
  const sealed = new Cipher(SECRET, "a").seal("héllo", "row-1");
  expect(new Cipher(SECRET, "a").open(sealed, "row-1")).toBe("héllo");
  expect(new Cipher(SECRET, "b").open(sealed, "row-1")).toBeNull();
  expect(new Cipher(`${SECRET}!`, "a").open(sealed, "row-1")).toBeNull();
  expect(new Cipher(SECRET, "a").open(sealed, "row-2")).toBeNull();
  expect(new Cipher(SECRET, "a").open("plain text", "row-1")).toBeNull();
  expect(new Cipher(SECRET, "a").seal("héllo", "row-1")).not.toBe(sealed);
});
