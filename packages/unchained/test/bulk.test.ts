import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Human } from "../src/core/define.ts";
import { setup } from "./setup.ts";

// Starting a database takes a second or more, and some tests start several.
setDefaultTimeout(30_000);

const REASON = "Waiting for the new purchase orders";
let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
const pick = async (status: string, limit: number) => {
  const q = { filters: { status }, limit };
  const { rows } = await t.kernel.records.list(t.lena, "invoices", q);
  return rows.map(({ id, version }) => ({ id, version }));
};
const hold = (who: Human, records: { id: string; version: string }[], over: object = {}) =>
  t.kernel.actions.bulk(who, "invoices", "hold", {
    records,
    input: { note: "No purchase order" },
    reason: REASON,
    ...over,
  });

describe("bulk actions", () => {
  test("each record is checked, changed and logged on its own", async () => {
    const open = await pick("open", 3);
    const [paid] = await pick("paid", 1);
    const records = [
      ...open.slice(0, 2),
      { id: open[2]?.id ?? "", version: "out of date" },
      paid as { id: string; version: string },
      { id: "99999", version: "x" },
    ];
    const res = await hold(t.sam, records);
    expect(res).toMatchObject({ done: 2, pending: 0, failed: 3 });
    expect(res.results.map((r) => [r.id, r.status, "code" in r ? r.code : null])).toEqual([
      [records[0]?.id ?? "", "done", null],
      [records[1]?.id ?? "", "done", null],
      [records[2]?.id ?? "", "failed", "conflict"],
      [records[3]?.id ?? "", "failed", "conflict"],
      ["99999", "failed", "not_found"],
    ]);
    const done = (await t.audit()).filter((e) => e.kind === "succeeded" && e.action === "hold");
    expect(done.map((e) => e.record).sort()).toEqual(
      open
        .slice(0, 2)
        .map((r) => r.id)
        .sort(),
    );
    expect(done.every((e) => e.reason === REASON)).toBe(true);
    const untouched = await t.kernel.records.get(t.sam, "invoices", open[2]?.id ?? "");
    expect(untouched.values.status).toBe("open");
  });

  test("a bad request as a whole changes nothing", async () => {
    const open = await pick("open", 2);
    const [first] = open;
    const invalid = [
      () => hold(t.sam, []),
      () => hold(t.sam, first ? [first, first] : []),
      () =>
        hold(
          t.sam,
          Array.from({ length: 101 }, (_, i) => ({ id: String(i), version: "x" })),
        ),
      () => hold(t.sam, open, { reason: "short" }),
      () => hold(t.sam, open, { input: {} }),
      // Each payment has its own bank reference, so this action isn't marked for bulk use.
      () =>
        t.kernel.actions.bulk(t.priya, "invoices", "mark_paid", {
          records: open,
          input: { reference: "BANK-1" },
          reason: REASON,
        }),
    ];
    for (const run of invalid) await expect(run()).rejects.toMatchObject({ code: "invalid" });
    const release = t.kernel.actions.bulk(t.sam, "invoices", "release", {
      records: open,
      reason: REASON,
    });
    await expect(release).rejects.toMatchObject({ code: "forbidden" });
    expect((await t.audit())[0]).toMatchObject({ kind: "denied", detail: "2 records at once" });
    expect((await pick("open", 2)).map((r) => r.version)).toEqual(open.map((r) => r.version));
  });

  test("records that need approval wait, one request each", async () => {
    const s = await setup((def) => {
      const invoices = def.resources.invoices as NonNullable<(typeof def.resources)[string]>;
      const edit = { ...invoices.edit, approval: { by: ["finance_lead"], when: big } };
      return {
        ...def,
        resources: { ...def.resources, invoices: { ...invoices, edit: edit as never } },
      };
    });
    const { rows } = await s.kernel.records.list(s.priya, "invoices", { limit: 40 });
    const large = rows.filter((r) => Number(r.values.amount) > 1000).length;
    const res = await s.kernel.actions.bulk(s.priya, "invoices", "edit", {
      records: rows.map(({ id, version }) => ({ id, version })),
      input: { due_date: "2027-06-01" },
      reason: REASON,
    });
    expect(res).toMatchObject({ pending: large, done: 40 - large, failed: 0 });
    expect(large).toBeGreaterThan(0);
    expect(await s.kernel.approvals.list(s.lena)).toHaveLength(large);
  });
});
const big = ({ record }: { record: Record<string, unknown> }) => Number(record.amount) > 1000;
