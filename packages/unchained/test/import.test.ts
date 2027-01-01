import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { AppDef, Human, ResourceDef } from "../src/core/define.ts";
import type { ImportFile, ImportMode } from "../src/core/import-file.ts";
import { manifest } from "../src/core/manifest.ts";
import { createHandler } from "../src/server/index.ts";
import { browser } from "./browser.ts";
import { ORIGIN, setup } from "./setup.ts";

setDefaultTimeout(30_000);

const REASON = "Bills from the old system";
type Cells = (string | null)[];
const file = (
  columns: string[],
  rows: Cells[],
  mode: ImportMode = "create",
  key: string | null = null,
): ImportFile => ({
  ...{ mode, key, columns },
  rows: rows.map((values, i) => ({ row: i + 2, values })),
});
const withVendors = (change: Partial<ResourceDef>) => (def: AppDef) => ({
  ...def,
  resources: {
    ...def.resources,
    vendors: { ...def.resources.vendors, ...change } as ResourceDef,
  },
});

type Setup = Awaited<ReturnType<typeof setup>>;
let t: Setup;
beforeAll(async () => {
  t = await setup();
});
/** Checks a file and imports it as it was checked, like the screen does. */
async function send(s: Setup, who: Human, name: string, f: ImportFile, reason = REASON) {
  const { rows } = await s.kernel.imports.check(who, name, f);
  const checked = {
    ...f,
    rows: f.rows.map((x, i) => ({ ...x, version: rows[i]?.version ?? null })),
  };
  return s.kernel.imports.run(who, name, { file: checked, reason, source: "bills.csv" });
}
const NEW = ["number", "vendor_id", "amount", "currency", "due_date"];

describe("importing", () => {
  test("adds and changes records together, each with its own history", async () => {
    const f = file(
      NEW,
      [
        ["IMP-1", "Halden Cloud", "120.50", "USD", "2027-02-01"],
        ["INV-2001", null, null, null, "2027-03-09"],
      ],
      "both",
      "number",
    );
    const { rows, approval } = await t.kernel.imports.check(t.priya, "invoices", f);
    expect(approval).toBe(false);
    expect(rows[0]).toMatchObject({
      ...{ row: 2, kind: "create", record: null, title: "IMP-1", problems: [] },
      changes: { vendor_id: { from: null, to: "2" } },
      links: { to: { vendor_id: { title: "Halden Cloud" } } },
    });
    expect(rows[1]).toMatchObject({ kind: "update", title: "INV-2001" });
    expect(Object.keys(rows[1]?.changes ?? {})).toEqual(["due_date"]);
    expect(await t.count("invoices")).toBe(84);

    expect(await send(t, t.priya, "invoices", f)).toEqual({
      ...{ status: "done", create: 1, update: 1 },
    });
    const log = await t.audit();
    expect(log[0]).toMatchObject({ kind: "succeeded", action: "edit", reason: REASON });
    const [whole] = log.filter((e) => e.kind === "succeeded" && e.action === "import");
    expect(whole).toMatchObject({ detail: "Imported 1 new, 1 changed" });
    expect(log.find((e) => e.kind === "started")?.input).toMatchObject({
      ...{ file: "bills.csv", mode: "both", match: "number", create: 1, update: 1 },
    });
    const list = await t.kernel.records.list(t.priya, "invoices", { search: "IMP-1" });
    const history = await t.kernel.records.history(t.priya, "invoices", list.rows[0]?.id ?? "");
    expect(history[0]).toMatchObject({
      ...{ kind: "succeeded", action: "create", reason: REASON, operation: whole?.operation },
      changes: { amount: { from: null, to: "120.50" } },
    });
    // The same file again has nothing left to do.
    await expect(send(t, t.priya, "invoices", f)).rejects.toMatchObject({ code: "invalid" });
  });

  test("names every problem by row and column, and then saves nothing", async () => {
    const f = file(
      NEW,
      [
        ["BAD-1", "Nobody Ltd", "lots", "USD", "2027-02-31"],
        ["BAD-2", "1", null, "USD", "2027-02-01"],
        ["BAD-3", "1", "5", "USD", "2027-02-01"],
      ],
      "both",
      "number",
    );
    const { rows } = await t.kernel.imports.check(t.priya, "invoices", f);
    const where = rows.map((x) => x.problems.map((p) => [p.row, p.column]));
    expect(where).toEqual([
      [
        [2, "vendor_id"],
        [2, "amount"],
        [2, "due_date"],
      ],
      [[3, "amount"]],
      [],
    ]);
    const before = await t.count("invoices");
    expect(await send(t, t.priya, "invoices", f)).toMatchObject({
      ...{ status: "refused", problems: [{ row: 2 }, { row: 2 }, { row: 2 }, { row: 3 }] },
    });
    expect(await t.count("invoices")).toBe(before);
  });

  test("undoes everything when the database refuses a row, and names all such rows", async () => {
    const before = await t.count("invoices");
    const row = (number: string) => [number, "1", "5", "USD", "2027-02-01"];
    const f = file(NEW, ["OK-1", "INV-2002", "OK-2", "INV-2003"].map(row));
    const result = await send(t, t.priya, "invoices", f);
    expect(result).toMatchObject({ status: "refused", problems: [{ row: 3 }, { row: 5 }] });
    expect(await t.count("invoices")).toBe(before);
    expect((await t.audit())[0]).toMatchObject({ kind: "failed", action: "import" });
  });

  test("never touches a column that isn't there, and an empty cell clears nothing", async () => {
    const f = file(["name", "category", "email"], [["Mori Design Studio", null, "a@b.test"]]);
    const edit = { ...f, mode: "update" as const, key: "name" };
    const { rows } = await t.kernel.imports.check(t.priya, "vendors", edit);
    expect(rows[0]?.changes).toEqual({
      email: { from: "billing@mori-design-studio.test", to: "a@b.test" },
    });
  });

  test("refuses rows it can't match for certain", async () => {
    const s = await setup();
    await s.company.write((tx) => tx.query("UPDATE vendors SET category = 'Twins' WHERE id < 3"));
    const check = async (key: string, rows: Cells[], mode: ImportMode = "update") =>
      (await s.kernel.imports.check(s.priya, "vendors", file([key, "country"], rows, mode, key)))
        .rows;
    expect((await check("category", [["Twins", "FR"]]))[0]?.problems).toHaveLength(1);
    expect((await check("name", [["Nobody", "FR"]]))[0]?.problems).toHaveLength(1);
    expect((await check("name", [[null, "FR"]]))[0]?.problems).toHaveLength(1);
    // The same number, written in two ways.
    const copies = await check("id", [
      ["1", "FR"],
      ["01", "DE"],
      ["nonsense", "DE"],
      ["99999999999999999999999", "DE"],
    ]);
    expect(copies.map((x) => x.kind)).toEqual(["problem", "problem", "problem", "problem"]);
    expect(copies[0]?.problems[0]?.message).toContain("row 3");
    const exists = await s.kernel.imports.check(
      s.priya,
      "vendors",
      file(["name"], [["Kestrel Legal"]], "create", "name"),
    );
    expect(exists.rows[0]?.kind).toBe("problem");
  });

  test("says so when a column can't be changed on an existing record", async () => {
    const columns = ["number", "amount", "due_date"];
    const rows = [
      ["INV-2004", "1", "2027-05-05"],
      ["INV-2005", null, "2027-05-05"],
    ];
    const f = file(columns, rows, "update", "number");
    const check = t.kernel.imports.check(t.priya, "invoices", f);
    // Amount is for new records only, so a file of changes can't have it at all.
    await expect(check).rejects.toMatchObject({ code: "not_found" });
    const both = await t.kernel.imports.check(t.priya, "invoices", { ...f, mode: "both" });
    expect(both.rows[0]?.problems).toMatchObject([{ column: "amount" }]);
    expect(both.rows[1]?.kind).toBe("update");
  });

  test("stops if a record changed since the file was checked", async () => {
    const f = file(["name", "country"], [["Solstice Travel", "PT"]], "update", "name");
    const { rows } = await t.kernel.imports.check(t.priya, "vendors", f);
    const [record] = rows;
    await t.company.write((tx) =>
      tx.query("UPDATE vendors SET category = 'Holidays' WHERE name = 'Solstice Travel'"),
    );
    const checked = {
      ...f,
      rows: [{ row: 2, values: f.rows[0]?.values ?? [], version: record?.version }],
    };
    const result = await t.kernel.imports.run(t.priya, "vendors", {
      file: checked,
      reason: REASON,
    });
    expect(result).toMatchObject({ status: "refused", problems: [{ row: 2 }] });
    // A row that wasn't checked at all would otherwise pass for a new record.
    expect(
      await t.kernel.imports.run(t.priya, "vendors", { file: f, reason: REASON }),
    ).toMatchObject({ status: "refused" });
  });
});

describe("who may import", () => {
  const one = file(["name"], [["Any Co"]]);

  test("only people with the role, a reason and the rights to create or edit", async () => {
    await expect(t.kernel.imports.check(t.sam, "vendors", one)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", action: "import" });
    await expect(send(t, t.priya, "vendors", one, "no")).rejects.toMatchObject({ code: "invalid" });
    // Sam may import, but only edit. Import gives no right to add anything.
    const s = await setup(withVendors({ import: { access: ["support"] } }));
    await expect(s.kernel.imports.check(s.sam, "vendors", one)).rejects.toMatchObject({
      code: "forbidden",
    });
    const found = manifest(s.kernel, s.sam).find((r) => r.name === "vendors")?.import;
    expect(found).toMatchObject({ creates: false, changes: true });
    expect(found?.fields.map((f) => f.name)).not.toContain("bank_account");
  });

  test("never an agent", async () => {
    const { actor } = await t.agent(t.priya);
    await expect(t.kernel.imports.check(actor as never, "vendors", one)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(manifest(t.kernel, actor).every((r) => r.import === null)).toBe(true);
  });

  test("needs two-factor sign-in if importing, creating or editing does", async () => {
    const s = await setup(withVendors({ import: { access: ["finance"], mfa: true } }));
    await expect(send(s, s.priya, "vendors", one)).rejects.toMatchObject({ code: "mfa_required" });
  });

  test("stays inside the person's row scope", async () => {
    const s = await setup(
      withVendors({
        scope: (h): Record<string, string> =>
          h.roles.includes("finance_lead") ? {} : { country: "GB" },
        create: { fields: ["name", "country"], access: ["finance"] },
      }),
    );
    const f = file(
      ["name", "country"],
      [
        ["Home", null],
        ["Away", "US"],
        ["Halden Cloud", "GB"],
      ],
      "both",
      "name",
    );
    const { rows } = await s.kernel.imports.check(s.priya, "vendors", f);
    // The last one exists in Norway. Saying so would tell what they may not see.
    expect(rows.map((x) => x.kind)).toEqual(["create", "problem", "create"]);
    expect(rows[0]?.changes.country).toEqual({ from: null, to: "GB" });
  });

  test("can't be used to guess a value they may not see", async () => {
    const s = await setup(
      withVendors({
        sensitive: { bank_account: ["finance_lead"] },
        create: { fields: ["name", "bank_account"], access: ["finance"] },
      }),
    );
    const guess = async (account: string) =>
      (
        await s.kernel.imports.check(
          s.priya,
          "vendors",
          file(["name", "bank_account"], [["Northwind Paper", account]], "both", "name"),
        )
      ).rows;
    expect(await guess("TEST-40210")).toEqual(await guess("TEST-1"));
    const made = await s.kernel.imports.check(
      s.priya,
      "vendors",
      file(["name", "bank_account"], [["New", "TEST-SECRET"]]),
    );
    expect(JSON.stringify(made)).not.toContain("TEST-SECRET");
    const keyed = file(["bank_account"], [["TEST-40210"]], "both", "bank_account");
    await expect(s.kernel.imports.check(s.priya, "vendors", keyed)).rejects.toMatchObject({
      code: "invalid",
    });
  });

  test("a definition that can't work stops the app from starting", async () => {
    const bad: Partial<ResourceDef>[] = [
      { import: { access: [] } },
      { import: { access: ["finance"] }, create: undefined as never, edit: undefined as never },
      { import: { access: ["finance"], approval: { by: ["support"] } } },
      { actions: { import: {} as never } },
    ];
    for (const change of bad) await expect(setup(withVendors(change))).rejects.toThrow("vendors");
  });
});

describe("files that need approval", () => {
  const vendors = file(
    ["name", "email", "bank_account"],
    [
      ["Quill & Co", "q@quill.test", "TEST-SECRET-9"],
      ["Kestrel Legal", "new@kestrel.test", null],
    ],
    "both",
    "name",
  );

  test("show the approver every change, and run once approved", async () => {
    const s = await setup();
    const res = await send(s, s.priya, "vendors", vendors);
    if (res.status !== "pending") throw new Error("expected a request");
    // The same file again is a copy.
    await expect(send(s, s.priya, "vendors", vendors)).rejects.toMatchObject({ code: "conflict" });
    const [shown] = await s.kernel.approvals.list(s.lena);
    expect(shown).toMatchObject({
      ...{ title: "1 new, 1 changed", canDecide: true, canReveal: true, input: {} },
      import: { file: "bills.csv", create: 1, update: 1 },
    });
    const rows = await s.kernel.approvals.importRows(s.lena, res.proposal, 0);
    expect(rows).toMatchObject({
      ...{ total: 2, stale: 0 },
      rows: [
        { title: "Quill & Co", record: null, changes: { bank_account: { to: "••••••" } } },
        { changes: { email: { from: "billing@kestrel-legal.test", to: "new@kestrel.test" } } },
      ],
    });
    expect(await s.kernel.approvals.reveal(s.lena, res.proposal)).toEqual({
      bank_account: { 2: "TEST-SECRET-9" },
    });
    const dump = JSON.stringify((await s.systemPg.query("SELECT * FROM unchained.imports")).rows);
    expect(dump).not.toContain("quill");

    await expect(s.kernel.approvals.decide(s.priya, res.proposal, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(s.kernel.approvals.decide(s.sam, res.proposal, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(s.kernel.approvals.importRows(s.sam, res.proposal, 0)).rejects.toMatchObject({
      code: "not_found",
    });
    await s.kernel.approvals.decide(s.lena, res.proposal, true);
    expect(await s.count("vendors")).toBe(13);
    expect((await s.kernel.approvals.get(s.priya, res.proposal))?.status).toBe("done");
    const own = (await s.audit()).filter((e) => e.action === "create" && e.kind === "succeeded");
    expect(own).toMatchObject([{ actor: { name: "Priya Nair" }, approvedBy: "Lena Fischer" }]);
    expect(JSON.stringify(await s.audit())).not.toContain("TEST-SECRET");
  });

  test("are deleted once nobody has to decide about them", async () => {
    const s = await setup();
    const left = async () =>
      (await s.systemPg.query<{ id: string }>("SELECT id FROM unchained.imports")).rows.map(
        (x) => x.id,
      );
    const ask = async (name: string) => {
      const res = await send(s, s.priya, "vendors", file(["name"], [[name]]));
      if (res.status !== "pending") throw new Error("expected a request");
      return res.proposal;
    };
    const [yes, no] = [await ask("Yes Ltd"), await ask("No Ltd")];
    const [fails, old, waits] = [
      await ask("Fails Ltd"),
      await ask("Old Ltd"),
      await ask("New Ltd"),
    ];
    await s.kernel.approvals.decide(s.lena, yes, true);
    expect(await left()).not.toContain(yes);
    await s.kernel.approvals.decide(s.lena, no, false, "We don't work with them");
    expect(await left()).not.toContain(no);
    await expect(s.kernel.approvals.importRows(s.priya, no, 0)).rejects.toThrow("it is gone");

    // Its server stopped halfway, and nobody looked at the other one for a month.
    await s.kernel.store.transaction((tx) => s.kernel.store.proposals.claim(tx, fails, s.lena));
    await s.systemPg.query(
      "UPDATE unchained.proposals SET started_at = now() - interval '16 minutes' WHERE id = $1",
      [fails],
    );
    await s.systemPg.query(
      "UPDATE unchained.proposals SET created_at = now() - interval '31 days' WHERE id = $1",
      [old],
    );
    await s.kernel.tidy();
    expect(await left()).toEqual([waits]);
    expect(await s.kernel.approvals.get(s.priya, old)).toMatchObject({
      ...{ status: "withdrawn", note: expect.stringContaining("30 days") },
    });
    await expect(s.kernel.approvals.decide(s.lena, old, true)).rejects.toMatchObject({
      code: "conflict",
    });
    await s.kernel.approvals.decide(s.lena, waits, true);
    expect(await left()).toEqual([]);
  });

  test("do nothing if a record changed, or the requester lost their access", async () => {
    const s = await setup();
    const res = await send(s, s.priya, "vendors", vendors);
    if (res.status !== "pending") throw new Error("expected a request");
    await s.company.write((tx) =>
      tx.query("UPDATE vendors SET country = 'FR' WHERE name = 'Kestrel Legal'"),
    );
    expect(await s.kernel.approvals.importRows(s.lena, res.proposal, 0)).toMatchObject({
      ...{ stale: 1, rows: [{ stale: false }, { stale: true }] },
    });
    await expect(s.kernel.approvals.decide(s.lena, res.proposal, true)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(await s.count("vendors")).toBe(12);
    expect(await s.kernel.approvals.get(s.priya, res.proposal)).toMatchObject({
      ...{ status: "failed", note: expect.stringContaining("Row 3") },
    });

    const other = await send(s, s.priya, "vendors", file(["name"], [["Later Ltd"]]));
    if (other.status !== "pending") throw new Error("expected a request");
    await s.kernel.store.people.upsert({
      ...{ email: "priya@acme.test", name: "Priya Nair", roles: ["support"] },
    });
    await expect(s.kernel.approvals.decide(s.lena, other.proposal, true)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(await s.count("vendors")).toBe(12);
  });

  test("are hidden from approvers who can't see all of it", async () => {
    const s = await setup(
      withVendors({
        scope: (h): Record<string, string> =>
          h.roles.includes("finance_lead") ? { country: "GB" } : {},
      }),
    );
    const res = await send(s, s.priya, "vendors", file(["name"], [["Unseen Ltd"]]));
    expect(res.status).toBe("pending");
    expect(await s.kernel.approvals.list(s.lena)).toEqual([]);
  });

  test("one record that needs approval is enough for the whole file", async () => {
    const rows = [
      ["BIG-1", "1", "5", "USD", "2027-02-01"],
      ["BIG-2", "1", "9000", "USD", "2027-02-01"],
    ];
    expect((await t.kernel.imports.check(t.priya, "invoices", file(NEW, rows))).approval).toBe(
      true,
    );
    const before = await t.count("invoices");
    expect((await send(t, t.priya, "invoices", file(NEW, rows))).status).toBe("pending");
    expect(await t.count("invoices")).toBe(before);
  });
});

test("the API takes a large file only from someone who is signed in", async () => {
  const assets = new Map();
  const handle = createHandler(t.kernel, { auth: { mode: "dev" }, origin: ORIGIN, assets });
  const priya = browser(handle);
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    ...{ row: i + 2, version: null },
    values: [`BULK-${i}`, "1", "5", "USD", "2027-02-01", "x".repeat(400)],
  }));
  const body = { file: { ...file(NEW, []), rows }, reason: REASON };
  expect((await priya.post("/import/invoices", body)).status).toBe(401);
  await priya.login("priya");
  const refused = await priya.post("/import/invoices", body);
  expect(refused.body.error).toContain("more or fewer values");
  // Checking goes in parts, so it keeps the limit of every other request.
  expect((await priya.post("/import/invoices/check", body.file)).body.error).toContain("too large");
});
