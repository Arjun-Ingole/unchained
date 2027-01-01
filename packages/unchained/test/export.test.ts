import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { AppDef, ResourceDef } from "../src/core/define.ts";
import { toCsv } from "../src/core/export.ts";
import { manifest } from "../src/core/manifest.ts";
import { createHandler } from "../src/server/index.ts";
import { ORIGIN, setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

const REASON = "Quarterly review with the accountants";
const csv = { format: "csv", reason: REASON } as const;
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});

describe("exporting", () => {
  test("follows the filter and sort, and logs the reason and row count", async () => {
    const q = { filters: { status: "on_hold" }, sort: "amount", dir: "desc" } as const;
    const file = await t.kernel.records.export(t.priya, "invoices", q, {
      format: "json",
      reason: REASON,
    });
    const rows = JSON.parse(file.body) as { status: string; amount: string }[];
    expect(rows).toHaveLength(12);
    expect(rows.every((r) => r.status === "on_hold")).toBe(true);
    const amounts = rows.map((r) => Number(r.amount));
    expect(amounts).toEqual(amounts.toSorted((a, b) => b - a));
    expect((await t.audit())[0]).toMatchObject({
      kind: "exported",
      actor: { name: "Priya Nair" },
      resource: "invoices",
      reason: REASON,
      detail: "Exported 12 records as JSON",
      input: { format: "json", filters: { status: "on_hold" }, sort: "amount" },
    });
  });

  test("masks sensitive columns even for people who may see them", async () => {
    const file = await t.kernel.records.export(t.lena, "vendors", {}, csv);
    expect(file.body).toContain("bank_account");
    expect(file.body).not.toContain("TEST-402");
    expect(file.rows).toBe(12);
  });

  test("is refused without its own role, a reason, or for agents", async () => {
    // Priya can read every vendor, but only finance leads may export them.
    await expect(t.kernel.records.export(t.priya, "vendors", {}, csv)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", action: "export" });
    const { actor } = await t.agent(t.lena);
    await expect(t.kernel.records.export(actor, "invoices", {}, csv)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      t.kernel.records.export(t.lena, "vendors", {}, { format: "csv", reason: "" }),
    ).rejects.toMatchObject({ code: "invalid" });
    const allowed = (who: typeof t.sam) =>
      manifest(t.kernel, who)
        .filter((r) => r.export)
        .map((r) => r.name);
    expect(allowed(t.sam)).toEqual([]);
    expect(allowed(t.priya)).toEqual(["invoices"]);
  });

  test("is refused by default, and without two-factor sign-in when that is required", async () => {
    const using = (exported: ResourceDef["export"]) =>
      setup((def: AppDef) => {
        const { export: _, ...vendors } = def.resources.vendors as ResourceDef;
        const resource = exported ? { ...vendors, export: exported } : vendors;
        return { ...def, resources: { ...def.resources, vendors: resource } };
      });
    const none = await using(undefined);
    await expect(none.kernel.records.export(none.lena, "vendors", {}, csv)).rejects.toMatchObject({
      code: "forbidden",
    });
    const strict = await using({ access: ["finance"], mfa: true });
    const run = (mfa: boolean) =>
      strict.kernel.records.export({ ...strict.lena, mfa }, "vendors", {}, csv);
    await expect(run(false)).rejects.toMatchObject({ code: "mfa_required" });
    expect((await run(true)).rows).toBe(12);
  });

  test("refuses too many rows instead of leaving some out", async () => {
    const s = await setup();
    await s.company.write((tx) =>
      tx.query("INSERT INTO vendors (name) SELECT 'V' || n FROM generate_series(1, 10000) n"),
    );
    await expect(s.kernel.records.export(s.lena, "vendors", {}, csv)).rejects.toThrow(
      "10,000 records at most",
    );
    const some = { filters: { name: { contains: "V12" } } };
    expect((await s.kernel.records.export(s.lena, "vendors", some, csv)).rows).toBe(111);
  });
});

test("CSV cells can't run as formulas, and numbers stay numbers", () => {
  const cells = (value: unknown) =>
    toCsv(["v"], [{ v: value }])
      .slice(1)
      .split("\r\n")[1];
  for (const evil of ["=1+1", "+1+1", "-1+1", "@SUM(A1)", " =1+1", "＝1+1"]) {
    expect(cells(evil)).toBe(`'${evil}`);
  }
  expect(cells('=HYPERLINK("http://x.test","a")')).toBe(`"'=HYPERLINK(""http://x.test"",""a"")"`);
  expect(cells("\t=1")).toBe("'\t=1");
  expect(cells("-12.50")).toBe("-12.50");
  expect(cells(null)).toBe("");
  expect(cells('a "b", c')).toBe('"a ""b"", c"');
  expect(toCsv(["v"], [{ v: "two\nlines" }])).toContain('"two\nlines"');
});

test("the API serves creating, bulk changes, counts, summaries, choices and exports", async () => {
  const handle = createHandler(t.kernel, {
    auth: { mode: "custom", authenticate: () => "priya@acme.test" },
    origin: ORIGIN,
    assets: new Map(),
  });
  const get = async (path: string) => (await handle(new Request(`${ORIGIN}/api/${path}`))).json();
  const post = (path: string, body: unknown) =>
    handle(
      new Request(`${ORIGIN}/api/${path}`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  expect(await get("count/invoices?f-in.status=paid&f-in.status=on_hold")).toMatchObject({
    more: false,
  });
  expect(
    await get("aggregate/invoices?measure=sum&column=amount&groupBy=status&f.status=open"),
  ).toMatchObject({ rows: [{ group: "open" }], more: false });
  expect(await get("aggregate/invoices?measure=median")).toMatchObject({ code: "invalid" });
  expect(await get("choices/vendors?search=halden")).toEqual([{ id: "2", title: "Halden Cloud" }]);

  const input = { number: "API-1", vendor_id: "2", amount: "10", currency: "USD" };
  const created = await post("r/invoices", {
    input: { ...input, due_date: "2027-03-01" },
    reason: REASON,
  });
  const { record } = (await created.json()) as { record: string };
  const { version } = await get(`r/invoices/${record}`);
  const bulk = await post("bulk/invoices/edit", {
    records: [{ id: record, version }],
    input: { due_date: "2027-03-02" },
    reason: REASON,
  });
  expect(await bulk.json()).toEqual({
    results: [{ id: record, status: "done" }],
    ...{ done: 1, pending: 0, failed: 0, unknown: 0 },
  });

  const file = await post("export/invoices?f.number=API-1", csv);
  expect(file.headers.get("content-disposition")).toMatch(
    /^attachment; filename="invoices-.*csv"$/,
  );
  expect(file.headers.get("content-type")).toStartWith("text/csv");
  expect(await file.text()).toContain("API-1");
  expect((await post("export/vendors", csv)).status).toBe(403);
});
