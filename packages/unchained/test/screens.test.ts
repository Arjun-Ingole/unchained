import { describe, expect, test } from "bun:test";
import { foldPairs, GROUPS, lookOf } from "../src/ui/features/audit/kinds.ts";
import { timeline } from "../src/ui/features/dashboards/series.ts";
import type { AuditEntry } from "../src/ui/lib/types.ts";
import { setup } from "./setup.ts";

const entry = (seq: number, kind: string, operation?: string): AuditEntry => ({
  ...{ seq, kind, at: "2027-01-01T00:00:00Z", actor: { kind: "human", id: "1", name: "Test" } },
  ...(operation ? { operation } : {}),
});

describe("the audit log on screen", () => {
  test("shows a change once, but never hides one that has no outcome", () => {
    const rows = foldPairs([
      ...[entry(5, "succeeded", "b"), entry(4, "started", "b")],
      ...[entry(3, "started", "a"), entry(2, "read")],
    ]);
    expect(rows.map((r) => [r.entry.seq, r.started?.seq])).toEqual([
      [5, 4],
      [3, undefined],
      [2, undefined],
    ]);
    expect(lookOf(entry(3, "started", "a"), true).label).toBe("No outcome");
  });

  test("the filter covers every kind the server can write, so nothing is out of reach", async () => {
    const source = await Bun.file(`${import.meta.dir}/../src/store/audit.ts`).text();
    const union = source.slice(source.indexOf("kind:"), source.indexOf("actor:"));
    const kinds = [...union.matchAll(/"(\w+)"/g)].map(([, kind = ""]) => kind);
    const covered = new Set(Object.values(GROUPS).flatMap((g) => g.kinds));
    expect(kinds.length).toBeGreaterThan(10);
    expect(kinds.filter((kind) => !covered.has(kind))).toEqual([]);
  });

  test("its filter choices are for auditors only", async () => {
    const t = await setup();
    await expect(t.kernel.auditOptions(t.sam)).rejects.toMatchObject({ code: "forbidden" });
    const options = await t.kernel.auditOptions(t.lena);
    expect(options.people.map((p) => p.name)).toContain("Sam Okafor");
    expect(options.resources).toContainEqual({ name: "vendors", label: "Vendors" });
  });
});

describe("dashboard timelines", () => {
  const rows = [
    { group: "2027-01-04", value: "5" },
    { group: "2027-01-25", value: "7.5" },
    { group: null, value: "99" },
  ];

  test("fill in periods without records, and leave out records without a date", () => {
    expect(timeline(rows, "week", 0).values).toEqual([5, 0, 0, 7.5]);
    expect(timeline(rows, "week", null).values).toEqual([5, null, null, 7.5]);
    expect(timeline([], "day", 0)).toEqual({ labels: [], values: [] });
  });

  test("have a different label for every period, also across years", () => {
    const years = [
      { group: "2026-01-05", value: "1" },
      { group: "2027-01-05", value: "1" },
    ];
    const { labels } = timeline(years, "day", 0);
    expect(labels).toHaveLength(366);
    expect(new Set(labels).size).toBe(366);
    const months = timeline(
      [
        { group: "2026-11-01", value: "1" },
        { group: "2027-02-01", value: "2" },
      ],
      ...(["month", 0] as const),
    );
    expect(months.values).toEqual([1, 0, 0, 2]);
  });

  test("one wrong date far away can't freeze the page", () => {
    const typo = [
      { group: "0207-01-01", value: "1" },
      { group: "2027-01-01", value: "1" },
    ];
    expect(timeline(typo, "day", 0).labels.length).toBeLessThanOrEqual(1000);
  });
});

test("agents show when they were last used", async () => {
  const t = await setup();
  const { id } = await t.kernel.createAgent(t.sam, {
    ...{ name: "Idle", resources: ["vendors"], canPropose: false, days: 1 },
  });
  const { id: busy } = await t.agent(t.sam);
  // The note is saved in the background.
  await t.kernel.store.audit.write({
    ...{ kind: "read", actor: { kind: "human", id: t.sam.id, name: t.sam.name } },
  });
  const agents = await t.kernel.store.agents.ownedBy(t.sam);
  expect(agents.find((a) => a.id === id)?.lastUsedAt).toBeNull();
  expect(agents.find((a) => a.id === busy)?.lastUsedAt).toBeString();
});
