import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Db, resource } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { everyDatabase } from "./databases.ts";

/** Databases sort small tables without looking at an index. */
const ROWS = 30_000;
const TABLE = {
  postgres: `CREATE TABLE events (id integer PRIMARY KEY, name text NOT NULL, rank integer,
    seen_at timestamp, made_at timestamp NOT NULL)`,
  mysql: `CREATE TABLE events (id integer PRIMARY KEY, name varchar(40) NOT NULL, \`rank\` integer,
    seen_at datetime, made_at datetime NOT NULL)`,
  sqlite: `CREATE TABLE events (id integer PRIMARY KEY, name text NOT NULL, rank integer,
    seen_at datetime, made_at datetime NOT NULL)`,
};
const day = (n: number) => new Date(Date.UTC(2020, 0, 1 + n)).toISOString().slice(0, 10);
/** Seven share each rank, which every tenth lacks. A few share a moment, and some have none. */
const rows = Array.from({ length: ROWS }, (_, i) => {
  const rank = i % 10 === 3 ? "NULL" : String(Math.floor((i * 7919) % ROWS) % 800);
  const seen = i % 50 === 7 ? "NULL" : `'${day((i * 37) % 2900)} 10:00:00'`;
  return `(${i + 1}, 'Event ${i}', ${rank}, ${seen}, '${day(i % 3000)} 00:00:00')`;
});
const events = resource({
  ...{ label: "Events", table: "events", title: "name", read: ["manager"] },
  columns: ["name", "rank", "seen_at", "made_at"],
  sort: { column: "seen_at", direction: "desc" },
});

everyDatabase((target) => {
  let t: TestApp;
  const asked: [string, unknown[]][] = [];
  beforeAll(async () => {
    await target.db.write(async (tx) => {
      await tx.query(TABLE[target.tables]);
      for (const column of ["rank", "seen_at", "made_at"]) {
        await tx.query(`CREATE INDEX by_${column} ON events (${tx.dialect.ident(column)})`);
      }
      for (let i = 0; i < ROWS; i += 5000) {
        await tx.query(`INSERT INTO events VALUES ${rows.slice(i, i + 5000).join(", ")}`);
      }
    });
    await target.db.write((tx) =>
      tx.query(target.tables === "mysql" ? "ANALYZE TABLE events" : "ANALYZE events"),
    );
    const spy: Db = {
      ...target.db,
      read: (fn) =>
        target.db.read((tx) =>
          fn({
            dialect: tx.dialect,
            query: (text, params = []) => {
              asked.push([text, params]);
              return tx.query(text, params);
            },
          }),
        ),
    };
    t = await app(spy, (def) => ({ ...def, resources: { ...def.resources, events } }));
  }, 60_000);
  afterAll(() => t.system.close());

  const list = (q: object) => t.kernel.records.list(t.manager, "events", q);

  for (const sort of ["rank", "seen_at", "made_at", "id"]) {
    for (const dir of ["asc", "desc"] as const) {
      test(`pages by ${sort}, ${dir}, are complete, in order and end with what is missing`, async () => {
        const q = { sort, dir, filters: { id: { lte: "450" } } };
        const pages = [];
        // Some pages start, end or lie entirely among the missing ones.
        for (let offset = 0; offset < 560; offset += 20) {
          pages.push(...(await list({ ...q, offset, limit: 20 })).rows);
        }
        expect(new Set(pages.map((r) => r.id)).size).toBe(450);
        expect(pages).toHaveLength(450);
        const values = pages.map((r) => r.values[sort]);
        const filled = values.filter((v) => v !== null);
        expect(values.slice(filled.length).every((v) => v === null)).toBe(true);
        const order = (a: unknown, b: unknown) =>
          a === b ? 0 : (a as number) < (b as number) ? -1 : 1;
        const sorted = filled.toSorted(order);
        expect(filled).toEqual(dir === "asc" ? sorted : sorted.reverse());
      });
    }
  }

  /** How the database finds the rows, in its own words. */
  async function plans(q: object): Promise<string> {
    asked.length = 0;
    const page = await list(q);
    expect(page.rows).toHaveLength(50);
    // MySQL 9 would answer with a drawing of the plan instead of a table.
    const explain = {
      postgres: "EXPLAIN",
      mysql: "EXPLAIN FORMAT=TRADITIONAL",
      sqlite: "EXPLAIN QUERY PLAN",
    }[target.tables];
    const found = [];
    for (const [text, params] of asked) {
      found.push(await target.db.read((tx) => tx.query(`${explain} ${text}`, params)));
    }
    return JSON.stringify(found);
  }

  test("an ordinary index serves every order, also newest first", async () => {
    const all = [
      {},
      ...["rank", "seen_at", "made_at"].flatMap((sort) => [
        { sort, dir: "asc" },
        { sort, dir: "desc" },
      ]),
    ];
    for (const q of all) {
      const plan = await plans(q);
      expect(plan).toContain(`by_${"sort" in q ? q.sort : "seen_at"}`);
      // Sorting the whole table, in the words of each database.
      expect(plan).not.toMatch(/Seq Scan|filesort|TEMP B-TREE FOR ORDER BY/);
    }
    expect(await plans({ sort: "id", dir: "desc" })).not.toMatch(/Seq Scan|filesort|TEMP B-TREE/);
  });

  test("a period of a few days uses the index too", async () => {
    const filters = { made_at: { gte: "2020-03-01T00:00:00Z", lt: "2020-03-27T00:00:00Z" } };
    const plan = await plans({ filters, sort: "made_at", dir: "desc" });
    const both = {
      postgres: /Index Cond: \(\(made_at >= .* AND \(made_at < /,
      mysql: /"type":"range".*"key":"by_made_at"/,
      sqlite: /SEARCH b USING INDEX by_made_at \(made_at>\? AND made_at<\?\)/,
    };
    expect(plan).toMatch(both[target.tables]);
  });
});
