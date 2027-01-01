import { expect, test } from "bun:test";
import type { Filters } from "../src/core/filters.ts";
import { dayOf, parseRelative, type Relative, relativeText } from "../src/core/when.ts";
import { relativeDay } from "../src/ui/features/records/filters.ts";
import { setup } from "./setup.ts";

test("moving days count in UTC, with weeks from Monday", () => {
  const at = (text: string, now: string) => dayOf(parseRelative(text) as Relative, new Date(now));
  // A Sunday, late in the evening.
  const sunday = "2027-01-31T23:30:00Z";
  expect(at("today", sunday)).toBe("2027-01-31");
  expect(at("week", sunday)).toBe("2027-01-25");
  expect(at("week+1w", sunday)).toBe("2027-02-01");
  expect(at("month-1m", sunday)).toBe("2026-12-01");
  expect(at("today-31d", sunday)).toBe("2026-12-31");
  expect(at("week", "2027-02-01T00:00:00Z")).toBe("2027-02-01");
  // The same day of a shorter month is its last one.
  expect(at("today+1m", sunday)).toBe("2027-02-28");
  expect(at("today-3m", "2028-05-31T12:00:00Z")).toBe("2028-02-29");
});

test("only the exact form counts", () => {
  for (const text of ["today", "week-26w", "month+1m"]) {
    expect(relativeText(parseRelative(text) as Relative)).toBe(text);
  }
  for (const text of ["Today", " today", "today +1d", "2027-01-01", "year", "now", ""]) {
    expect(parseRelative(text)).toBeNull();
  }
});

test("they read like words on a chip", () => {
  const said = ["today", "today-1d", "today+14d", "week", "week+1w", "month-1m", "month-3m"];
  expect(said.map(relativeDay)).toEqual([
    ...["today", "1 day ago", "14 days from now", "the start of this week"],
    ...["the start of next week", "the start of last month"],
    "3 months before the start of this month",
  ]);
  expect(relativeDay("2027-01-01")).toBeNull();
});

test("a saved view and an address keep them as they are", async () => {
  const t = await setup();
  const content = { name: "Due soon", shared: false, columns: null };
  const query = "f-gte.due_date=today&f-lt.due_date=today%2B7d";
  const { id } = await t.kernel.views.create(t.priya, "invoices", { ...content, query });
  const view = (await t.kernel.views.list(t.priya)).find((v) => v.id === id);
  expect(view?.query).toBe(query);
});

test("a dashboard with a filter that can't work stops the app from starting", async () => {
  const start = (filters: Filters) =>
    setup((def) => ({
      ...def,
      dashboards: {
        due: {
          ...{ label: "Due", read: ["finance"] },
          widgets: [
            { kind: "number", label: "Due", resource: "invoices", measure: "count", filters },
          ],
        },
      },
    }));
  await expect(start({ status: { gt: "open" } })).rejects.toThrow(`"gt" can't be used`);
  await expect(start({ due_date: { in: ["today"] } })).rejects.toThrow("can't be used");
  await start({ due_date: { gte: "week", lt: "week+1w" } });
}, 30_000);
