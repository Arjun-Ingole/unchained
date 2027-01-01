import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Filters } from "../../src/core/filters.ts";
import { dayOf, parseRelative, type Relative } from "../../src/core/when.ts";
import { app, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

const day = (text: string) => dayOf(parseRelative(text) as Relative);

everyDatabase((target) => {
  let t: TestApp;
  beforeAll(async () => {
    t = await app(target.db);
    const days = ["today-91d", "today-90d", "today-1d", "today", "today+6d", "today+7d"];
    await add(
      target.db,
      "parcels",
      days.map((label) => {
        const last = target.tables === "postgres" ? "23:59:59.999Z" : "23:59:59.999";
        const seen_at = `${day(label)} ${last}`;
        return { label, region: "north", due: day(label), seen_at };
      }),
    );
  }, 60_000);
  afterAll(() => t?.system.close());
  const found = async (filters: Filters) => (await t.labels({ filters })).toSorted();

  test("a date that moves with the calendar finds the same days everywhere", async () => {
    const soon = ["today", "today+6d"];
    expect(await found({ due: { gte: "today", lt: "today+7d" } })).toEqual(soon);
    expect(await found({ due: "today" })).toEqual(["today"]);
    const past = ["today-1d", "today-90d"];
    expect(await found({ due: { gte: "today-90d", lt: "today" } })).toEqual(past);
  });

  test("a moment counts from midnight", async () => {
    const soon = ["today", "today+6d"];
    expect(await found({ seen_at: { gte: "today", lt: "today+7d" } })).toEqual(soon);
    expect(await found({ seen_at: { lt: "today-90d" } })).toEqual(["today-91d"]);
  });

  test("text that only looks like one is still text", async () => {
    expect(await found({ label: "today" })).toEqual(["today"]);
    for (const wrong of ["today+7", "todays", "tomorrow", "now", "week+1y", "today+99999d"]) {
      const list = t.labels({ filters: { due: { gte: wrong } } });
      await expect(list).rejects.toMatchObject({ code: "invalid" });
    }
  });
});
