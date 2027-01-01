import { afterAll, beforeAll, expect, test } from "bun:test";
import { type ImportFile, type ImportMode, WHOLE_KEY } from "../../src/core/import-file.ts";
import { now, resource } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { everyDatabase } from "./databases.ts";

/* Files and search for a table whose key is two columns, such as who is in which team. */

const sql = { postgres: "timestamptz", mysql: "datetime(6)", sqlite: "datetime" };
const access = ["manager", "north", "south"];
const fields = ["team", "person", "role", "region"];
const seats = resource({
  ...{ label: "Seats", table: "seats", title: "role", read: access },
  columns: [...fields, "since"],
  scope: (h): Record<string, string> =>
    h.roles.includes("manager") ? {} : { region: h.roles[0] as string },
  search: ["role"],
  touch: { since: now },
  create: { fields, access },
  edit: { fields: ["role"], access },
  import: { access },
});
const reason = "Asked for by phone";
const seat = (team: string, person: string, region = "north") => ({
  ...{ team, person, region, role: "member" },
});

everyDatabase((target) => {
  let t: TestApp;
  beforeAll(async () => {
    await target.db.write((tx) =>
      tx.query(`CREATE TABLE seats (team varchar(40) NOT NULL, person integer NOT NULL,
        role varchar(20) NOT NULL, region varchar(20) NOT NULL, since ${sql[target.tables]},
        PRIMARY KEY (team, person))`),
    );
    t = await app(target.db, (def) => ({ ...def, resources: { ...def.resources, seats } }));
  }, 60_000);
  afterAll(() => t.system.close());

  const columns = ["team", "person", "role", "region"];
  const about = (rows: (string | null)[][], mode: ImportMode = "both"): ImportFile => ({
    ...{ mode, key: WHOLE_KEY, columns },
    rows: rows.map((values, i) => ({ row: i + 2, values })),
  });
  const check = async (f: ImportFile, who = t.manager) =>
    (await t.kernel.imports.check(who, "seats", f)).rows;

  test("finds each record by all of it", async () => {
    await t.create(t.manager, "seats", seat("import,1", "1"));
    await t.create(t.manager, "seats", seat("import,1", "2"));
    const file = about([
      ["import,1", "01", "guest", null],
      ["import,1", "2", "member", null],
      ["import,1", "3", "member", "north"],
    ]);
    const rows = await check(file);
    expect(rows.map((x) => [x.kind, x.record])).toEqual([
      ["update", "import%2C1,1"],
      ["same", "import%2C1,2"],
      ["create", null],
    ]);
    const checked = file.rows.map((x, i) => ({ ...x, version: rows[i]?.version ?? null }));
    const body = { file: { ...file, rows: checked }, reason };
    const done = await t.kernel.imports.run(t.manager, "seats", body);
    expect(done).toEqual({ status: "done", create: 1, update: 1 });
    const { values } = await t.kernel.records.get(t.manager, "seats", "import%2C1,1");
    expect(values).toMatchObject({ role: "guest", region: "north" });
    // `touch` also goes for what a file changes.
    expect(values.since).not.toBeNull();
  });

  test("says what is missing, twice in it, or someone else's", async () => {
    await t.create(t.manager, "seats", seat("theirs", "1", "south"));
    const rows = await check(
      about([
        ["a", null, "guest", "north"],
        ["b", "1", "guest", "north"],
        ["b", "01", "guest", "north"],
        ["b", "x", "guest", "north"],
      ]),
    );
    expect(rows.map((x) => x.problems.map((p) => [p.column, p.message]))).toEqual([
      [["person", "Fill this in."]],
      [["team", "The same as in row 4."]],
      [["team", "The same as in row 3."]],
      [["person", "Enter a number"]],
    ]);
    const theirs = {
      ...about([["theirs", "1", "x"]], "update"),
      columns: ["team", "person", "role"],
    };
    const [hidden] = await check(theirs, t.north);
    expect(hidden?.problems[0]?.message).toContain("Not found, or you don't have access");
    const half = { ...about([["a", "1"]]), columns: ["team", "role"] };
    await expect(check(half)).rejects.toThrow("What to match by isn't in the file");
  });

  test("is found by search, and called by its title", async () => {
    await t.create(t.manager, "seats", { ...seat("find", "9"), role: "night guard" });
    const { found } = await t.kernel.search.all(t.manager, "guard");
    expect(found).toMatchObject([{ resource: "seats", id: "find,9", title: "night guard" }]);
  });
});
