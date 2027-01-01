import { describe, expect, test } from "bun:test";
import { filterParams, parseFilters } from "../src/core/filters.ts";
import { manifest } from "../src/core/manifest.ts";
import { activityOf, sentence } from "../src/ui/features/records/activity.ts";
import {
  type FilterItem,
  filtersOf,
  itemsOf,
  linkedKeys,
  operatorsOf,
  describe as say,
  withItem,
  withoutItem,
} from "../src/ui/features/records/filters.ts";
import {
  changesBetween,
  fieldProblem,
  fromLocal,
  problemsIn,
  rebase,
  startValues,
  toInput,
  toLocal,
} from "../src/ui/features/records/form.ts";
import { prepare } from "../src/ui/features/records/prepare.ts";
import { cleanTerm, ownAddress } from "../src/ui/features/search/term.ts";
import { sameQuery } from "../src/ui/features/views/use-views.ts";
import { ApiError } from "../src/ui/lib/api.ts";
import { textDiff } from "../src/ui/lib/text-diff.ts";
import type { AuditEntry, Column, Field, Resource } from "../src/ui/lib/types.ts";
import { setup } from "./setup.ts";

const { kernel, priya } = await setup();
const resources = manifest(kernel, priya);
const invoices = resources.find((r) => r.name === "invoices") as Resource;
const column = (name: string) => invoices.columns.find((c) => c.name === name) as Column;
const field = (f: Partial<Field> & { name: string }): Field => ({
  label: f.name,
  type: "text",
  required: false,
  nullable: false,
  ...f,
});

describe("filters", () => {
  const open: FilterItem = { column: "status", op: "is", value: "open" };
  const large: FilterItem = { column: "amount", op: "gte", value: "1000" };
  const small: FilterItem = { column: "amount", op: "lt", value: "5000" };

  test("survive a trip through the address", () => {
    const items: FilterItem[] = [
      open,
      large,
      small,
      { column: "vendor_id", op: "in", value: ["2", "3"] },
      { column: "hold_note", op: "empty", value: true },
    ];
    const params = new URLSearchParams(filterParams(filtersOf(items)));
    expect(itemsOf(parseFilters(params))).toEqual(items);
  });
  test("a column can have several conditions, but each kind only once", () => {
    expect(withItem([open, large], small)).toEqual([open, large, small]);
    expect(withItem([open, large], { ...large, value: "2" })).toEqual([
      open,
      { ...large, value: "2" },
    ]);
  });
  test("editing a condition keeps its place, also when its operator changes", () => {
    const more: FilterItem = { ...large, op: "gt" };
    expect(withItem([large, open], more, large)).toEqual([more, open]);
    // Changing "at least" into "less than" must not leave two "less than".
    expect(withItem([large, open, small], { ...small, value: "9" }, large)).toEqual([
      { ...small, value: "9" },
      open,
    ]);
    expect(withoutItem([large, open], open)).toEqual([large]);
  });
  test("read like a sentence", () => {
    const words = (item: FilterItem) => say(item, invoices.columns, { vendors: { 2: "Halden" } });
    expect(words(open)).toEqual({ label: "Status", value: "is Open" });
    expect(words({ column: "status", op: "in", value: ["open", "on_hold"] }).value).toBe(
      "is Open or On hold",
    );
    expect(words(large).value).toBe("is at least 1,000");
    expect(words({ column: "vendor_id", op: "not", value: "2" }).value).toBe("is not Halden");
    expect(words({ column: "vendor_id", op: "is", value: "9" }).value).toBe("is #9");
    expect(words({ column: "hold_note", op: "empty", value: true }).value).toBe("is empty");
    // Addresses can be edited by hand.
    expect(words({ column: "due_date", op: "is", value: "soon" }).value).toBe("is soon");
    expect(words({ column: "gone", op: "is", value: "x" }).label).toBe("Gone");
  });
  test("linked columns only offer what makes sense for a key", () => {
    expect(operatorsOf(column("vendor_id")).map((o) => o.op)).not.toContain("gt");
    expect(operatorsOf(column("amount")).map((o) => o.op)).toContain("gt");
    expect(
      linkedKeys([open, { column: "vendor_id", op: "in", value: ["3", "2"] }], invoices.columns),
    ).toEqual({ vendors: ["2", "3"] });
  });
});

describe("forms", () => {
  test("a linked column is called after what it shows", () => {
    expect(prepare(invoices).columns.find((c) => c.name === "vendor_id")?.label).toBe("Vendor");
  });
  const fields = [
    field({ name: "name", required: true }),
    field({ name: "note", nullable: true }),
    field({ name: "due", type: "date" }),
    field({ name: "count", type: "number", numeric: true }),
  ];
  test("an edit sends only what changed, and clearing a field sends null", () => {
    const start = startValues(fields, { name: "A", note: "x", due: "2027-01-01", count: 3 });
    const now = { ...start, note: "", count: "4" };
    expect(toInput(fields, now, start, "edit")).toEqual({ note: null, count: 4 });
  });
  test("other forms leave out empty fields", () => {
    const start = startValues(fields);
    expect(toInput(fields, { ...start, name: "B" }, start, "create")).toEqual({ name: "B" });
    expect(toInput(fields, { ...start, due: "2027-02-02" }, start, "bulk")).toEqual({
      due: "2027-02-02",
    });
  });
  test("a masked value is never offered as the real one", () => {
    const columns = [{ ...column("number"), name: "name", sensitive: true }];
    expect(startValues(fields, { name: "••••••" }, columns).name).toBe("");
  });
  test("times are shown in local time and sent with their zone", () => {
    const seen = [field({ name: "seen", type: "datetime" })];
    // Read from a column without a time zone, where it counts as UTC.
    const record = { seen: "2026-07-01T00:01:07+00:00" };
    const zones = {
      "America/New_York": ["2026-06-30T20:01:07", "2026-06-30T20:09"],
      "Asia/Kolkata": ["2026-07-01T05:31:07", "2026-07-01T05:39"],
      "Pacific/Chatham": ["2026-07-01T12:46:07", "2026-07-01T12:54"],
      UTC: ["2026-07-01T00:01:07", "2026-07-01T00:09"],
    };
    const before = process.env.TZ;
    try {
      for (const [zone, [shown, typed]] of Object.entries(zones)) {
        process.env.TZ = zone;
        const start = startValues(seen, record);
        expect(start.seen).toBe(shown);
        expect(toInput(seen, start, start, "edit")).toEqual({});
        const sent = toInput(seen, { seen: typed as string }, start, "edit");
        expect(sent).toEqual({ seen: "2026-07-01T00:09:00.000Z" });
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
    const at = "2027-03-04T05:06:00.000Z";
    expect(fromLocal(toLocal(at))).toBe(at);
    expect(toLocal("nonsense")).toBe("");
  });
  test("problems are found before sending", () => {
    const start = startValues(fields, { name: "A", due: "2027-01-01" });
    expect(problemsIn(fields, { ...start, due: "", name: "" }, start, "edit")).toEqual({
      due: "This can't be empty.",
    });
    expect(problemsIn(fields, { name: "", count: "-" }, {}, "create")).toEqual({
      name: "Fill this in.",
      count: "Enter a number.",
    });
    const json = [field({ name: "data", type: "json" })];
    expect(problemsIn(json, { data: "{" }, {}, "run").data).toBe("This isn't valid JSON.");
  });
  test("the server's answer lands on the field it is about", async () => {
    const note = [field({ name: "note", label: "Note" })];
    const answer = async (run: () => Promise<unknown>) => {
      const e = (await run().then(
        () => null,
        (x) => x,
      )) as { message: string; code: string; status: number };
      return new ApiError(e.message, e.status, e.code);
    };
    const { rows } = await kernel.records.list(priya, "invoices", { filters: { status: "open" } });
    const row = rows[0] as { id: string; version: string };
    const body = { input: { note: "a" }, reason: "Long enough reason", version: row.version };
    const refused = await answer(() => kernel.actions.run(priya, "invoices", row.id, "hold", body));
    expect(fieldProblem(note, refused)).toEqual({ note: "Use at least 3 characters." });

    const create = invoices.create?.fields ?? [];
    const input = {
      number: "INV-1",
      vendor_id: "9999",
      amount: "1",
      currency: "EUR",
      due_date: "2027-01-01",
    };
    const missing = await answer(() =>
      kernel.actions.create(priya, "invoices", { input, reason: "Long enough reason" }),
    );
    expect(fieldProblem(create, missing)?.vendor_id).toStartWith("Not found");
    expect(fieldProblem(note, new ApiError("note: changed", 409, "conflict"))).toBeNull();
  });
  test("edits survive someone else's change", () => {
    const start = { a: "1", b: "1", c: "1" };
    const latest = { a: "2", b: "2", c: "1" };
    expect(rebase({ a: "9", b: "1", c: "1" }, start, latest)).toEqual({ a: "9", b: "2", c: "1" });
    expect(changesBetween({ a: 1, b: null }, { a: 1, b: 2 })).toEqual({ b: { from: null, to: 2 } });
  });
});

describe("activity", () => {
  let seq = 100;
  const entry = (kind: string, id = "p", more: Partial<AuditEntry> = {}): AuditEntry => ({
    seq: seq--,
    at: "2027-01-01T00:00:00Z",
    kind,
    actor: { kind: "human", id, name: id },
    ...more,
  });
  test("views between two changes become one line per person", () => {
    const items = activityOf([
      entry("read"),
      entry("read", "q"),
      entry("read"),
      entry("succeeded", "p", { operation: "1" }),
      entry("started", "p", { operation: "1" }),
      entry("read"),
    ]);
    expect(items.map((x) => [x.kind, x.kind === "views" && x.times])).toEqual([
      ["views", 2],
      ["views", 1],
      ["entry", false],
      ["views", 1],
    ]);
  });
  test("a change without an outcome stays visible", () => {
    const [item] = activityOf([entry("started", "p", { operation: "2", action: "hold" })]);
    expect(item && sentence(item.entry, invoices)).toBe(
      "started “Put on hold”, and the outcome is unknown",
    );
  });
});

describe("text differences", () => {
  test("shows which words changed", () => {
    expect(textDiff("call them on Monday", "call them on Friday")).toEqual([
      { text: "call them on ", in: "both" },
      { text: "Monday", in: "old" },
      { text: "Friday", in: "new" },
    ]);
  });
  test("gives up when little is left of the old text", () => {
    expect(textDiff("one two three", "something else entirely here")).toBeNull();
    expect(textDiff("a ".repeat(500), "a")).toBeNull();
  });
});

describe("search terms", () => {
  test("lose what came along when they were copied", () => {
    const same: [string, string][] = [
      [" ann@mail.test ", "ann@mail.test"],
      ["Ann Lee <ann@mail.test>,", "ann@mail.test"],
      ["mailto:ann@mail.test", "ann@mail.test"],
      ["“10455”,", "10455"],
      ["#10455", "10455"],
      ["Order #INV-2007", "INV-2007"],
      ["\u200bINV-2007\u00a0", "INV-2007"],
      ["Smith & Co", "Smith & Co"],
      ["C#", "C#"],
      ["100% cotton", "100% cotton"],
      ["#", "#"],
      ["", ""],
    ];
    for (const [given, wanted] of same) expect([given, cleanTerm(given)]).toEqual([given, wanted]);
  });

  test("that are links to this app lead there, and no others do", () => {
    const origin = "https://tools.example.com";
    expect(ownAddress(`${origin}/r/orders/7?view=full `, origin)).toBe("/r/orders/7?view=full");
    for (const text of ["https://evil.test/r/x", "javascript:alert(1)", "//evil.test", "r/x", ""]) {
      expect(ownAddress(text, origin)).toBeNull();
    }
    // A path that starts with two slashes would lead to another site.
    expect(ownAddress(`${origin}//evil.test`, origin)).toBeNull();
  });
});

test("the same filters in another order are the same view", () => {
  expect(sameQuery("f.a=1&sort=b&dir=asc", "sort=b&dir=asc&f.a=1")).toBe(true);
  expect(sameQuery("f-in.a=1&f-in.a=2", "f-in.a=1")).toBe(false);
});
