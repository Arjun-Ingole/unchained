import { afterAll, beforeAll, expect, test } from "bun:test";
import { action, cuid, now, type ResourceDef, resource, ulid, uuid } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { everyDatabase } from "./databases.ts";

/** What an ORM makes when it fills the key and the times itself: required, without defaults. */
const TABLE = {
  postgres: `CREATE TABLE tickets (id text PRIMARY KEY, title text NOT NULL,
    state varchar(20) NOT NULL, due date NOT NULL, "createdAt" timestamp(3) NOT NULL,
    "updatedAt" timestamp(3) NOT NULL, revision bigint)`,
  mysql: `CREATE TABLE tickets (id varchar(191) PRIMARY KEY, title varchar(191) NOT NULL,
    state varchar(20) NOT NULL, due date NOT NULL, createdAt datetime(3) NOT NULL,
    updatedAt datetime(3) NOT NULL, revision bigint)`,
  sqlite: `CREATE TABLE tickets (id text PRIMARY KEY NOT NULL, title text NOT NULL,
    state varchar(20) NOT NULL, due date NOT NULL, "createdAt" datetime NOT NULL,
    "updatedAt" datetime NOT NULL, revision bigint)`,
};
const who = { access: ["manager"] };
const tickets = resource({
  ...{ label: "Tickets", table: "tickets", title: "title", read: ["manager"] },
  columns: ["title", "state", "due", "createdAt", "updatedAt", "revision"],
  defaults: { id: cuid, createdAt: now, due: now, state: "draft" },
  touch: { updatedAt: now, revision: (at) => at.getTime() },
  create: { fields: ["title", "state"], ...who },
  edit: { fields: ["title"], ...who },
  actions: {
    by_sql: action({
      ...{ label: "By SQL", description: "Changes it with SQL.", ...who },
      run: async ({ record, sql }) => {
        await sql`UPDATE tickets SET title = 'x' WHERE id = ${record.id as string}`;
      },
    }),
    nothing: action({
      ...{ label: "Nothing", description: "Changes nothing.", ...who },
      run: async () => {},
    }),
  },
});

everyDatabase((target) => {
  let t: TestApp;
  const starts = (change: Partial<ResourceDef>) =>
    app(target.db, (def) => ({
      ...def,
      resources: { ...def.resources, tickets: { ...tickets, ...change } },
    }));
  beforeAll(async () => {
    await target.db.write((tx) => tx.query(TABLE[target.tables]));
    t = await starts({});
  }, 60_000);
  afterAll(() => t.system.close());
  const get = (id: string) => t.kernel.records.get(t.manager, "tickets", id);
  const run = async (id: string, key: string, input?: object) => {
    const { version } = await get(id);
    const body = { input, version, reason: "Asked for by phone" };
    await t.kernel.actions.run(t.manager, "tickets", id, key, body);
    return (await get(id)).values;
  };
  const ago = (at: unknown) => Date.now() - Date.parse(at as string);

  test("a record is created without typing what the app usually fills in", async () => {
    const id = await t.create(t.manager, "tickets", { title: "One" });
    expect(id).toMatch(/^c[0-9a-z]{24}$/);
    const { values } = await get(id);
    expect(values.state).toBe("draft");
    expect(ago(values.createdAt)).toBeLessThan(60_000);
    expect(values.updatedAt).toBe(values.createdAt);
    expect(new Date(Number(values.revision)).toISOString()).toBe(
      new Date(values.createdAt as string).toISOString(),
    );
    expect(values.due).toBe((values.createdAt as string).slice(0, 10));
  });

  test("what was typed comes before a default", async () => {
    const id = await t.create(t.manager, "tickets", { title: "Two", state: "open" });
    expect((await get(id)).values.state).toBe("open");
  });

  test("every change sets what touch names, also one made with SQL", async () => {
    const id = await t.create(t.manager, "tickets", { title: "Three" });
    let { values: before } = await get(id);
    const steps: [string, object?][] = [["edit", { title: "3" }], ["by_sql"]];
    for (const [key, input] of steps) {
      await Bun.sleep(5);
      const after = await run(id, key, input);
      expect(after.title).not.toBe(before.title);
      expect(after.createdAt).toBe(before.createdAt);
      expect(Date.parse(after.updatedAt as string)).toBeGreaterThan(
        Date.parse(before.updatedAt as string),
      );
      before = after;
    }
    expect(await run(id, "nothing")).toEqual(before);
  });

  test("mistakes stop the app from starting", async () => {
    const edit = { fields: ["title", "updatedAt"], access: ["manager"] };
    for (const [change, message] of [
      [{ defaults: { id: cuid } }, 'create needs "due"'],
      [{ defaults: { ...tickets.defaults, colour: "red" } }, 'column "colour" does not exist'],
      [{ defaults: { ...tickets.defaults, revision: now } }, "now() can't fill"],
      [{ touch: { id: uuid, updatedAt: now } }, 'the key "id"'],
      [{ edit }, "is set by touch"],
    ] as [Partial<ResourceDef>, string][]) {
      await expect(starts(change)).rejects.toThrow(message);
    }
  });
});

test("keys are unique, sorted by time and in the usual form", () => {
  const [early, late] = [new Date("2026-01-01"), new Date("2026-01-02")];
  for (const [make, form] of [
    [cuid, /^c[0-9a-z]{24}$/],
    [ulid, /^0[0-9A-HJKMNP-TV-Z]{25}$/],
  ] as const) {
    expect(make(early)).toMatch(form);
    expect(make(early) < make(late)).toBe(true);
  }
  // The time at the start of a ULID, as its specification gives it.
  expect(ulid(new Date(1469918176385)).slice(0, 10)).toBe("01ARYZ6S41");
  for (const make of [cuid, ulid, uuid]) {
    expect(new Set(Array.from({ length: 2000 }, () => make())).size).toBe(2000);
  }
});
