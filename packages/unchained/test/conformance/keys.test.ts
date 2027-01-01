import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { manifest } from "../../src/core/manifest.ts";
import { now, type ResourceDef, readSchema, resource } from "../../src/index.ts";
import { app, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

const SEATS = `CREATE TABLE seats (team varchar(40) NOT NULL, person integer NOT NULL,
  role varchar(20) NOT NULL, region varchar(20) NOT NULL, since TIME, PRIMARY KEY (team, person))`;
const sql = { postgres: "timestamptz", mysql: "datetime(6)", sqlite: "datetime" };

const ALL = ["manager", "north", "south"];
const fields = ["team", "person", "role", "region"];
const seats = resource({
  ...{ label: "Seats", table: "seats", title: "role", read: ALL },
  columns: [...fields, "since"],
  scope: (h): Record<string, string> =>
    h.roles.includes("manager") ? {} : { region: h.roles[0] as string },
  touch: { since: now },
  create: { fields, access: ALL },
  edit: {
    ...{ fields: ["role"], access: ALL, bulk: true },
    approval: { by: ["manager"], when: ({ input }) => input.role === "owner" },
  },
});
const open = resource({
  ...{ label: "Open", table: "north_seats", title: "role", read: ALL },
  ...{ columns: ["team", "person", "role"], primaryKey: ["team", "person"] },
});

everyDatabase((target) => {
  let t: TestApp;
  const starts = (resources: Record<string, ResourceDef>) =>
    app(target.db, (def) => ({ ...def, resources: { ...def.resources, ...resources } }));
  beforeAll(async () => {
    await target.db.write(async (tx) => {
      await tx.query(SEATS.replace("TIME", sql[target.tables]));
      await tx.query("CREATE VIEW north_seats AS SELECT * FROM seats WHERE region = 'north'");
    });
    t = await starts({ seats, open });
  }, 60_000);
  afterAll(() => t.system.close());
  const reason = "Asked for by phone";
  const seat = (team: string, person: string, region = "north") => ({
    ...{ team, person, region, role: "member" },
  });
  const change = async (id: string, role: string, who = t.manager) => {
    const { version } = await t.kernel.records.get(who, "seats", id);
    const body = { input: { role }, version, reason };
    return t.kernel.actions.run(who, "seats", id, "edit", body);
  };

  describe("a key of several columns", () => {
    test("names exactly one record, whatever is in it", async () => {
      const teams = ["a", "a,1", "a%2C1", "é / b", "a b"];
      for (const team of teams) {
        const id = await t.create(t.manager, "seats", seat(team, "1"));
        const found = await t.kernel.records.get(t.manager, "seats", id);
        expect(found).toMatchObject({ id, values: { team, person: 1 } });
      }
      expect(await t.create(t.manager, "seats", seat("a,b", "7"))).toBe("a%2Cb,7");
      const { rows } = await t.kernel.records.list(t.manager, "seats", {});
      expect(new Set(rows.map((r) => r.id)).size).toBe(teams.length + 1);
    });

    test("finds nothing when it isn't whole, and never another record", async () => {
      for (const id of ["a", "a,", "a,1,1", "a,2", "%,1", "A,1", ",", "a,1 OR 1=1", "a%2C1"]) {
        const found = t.kernel.records.get(t.manager, "seats", id);
        const refused = await found.catch((e) => e.code);
        expect([id, refused]).toEqual([id, expect.stringMatching(/^(not_found|invalid)$/)]);
      }
    });

    test("changes only its own record, sets what touch names, and logs it", async () => {
      await change("a,1", "captain");
      const roles = async (id: string) =>
        (await t.kernel.records.get(t.manager, "seats", id)).values.role;
      expect(await roles("a,1")).toBe("captain");
      expect(await roles("a%2C1,1")).toBe("member");
      const [entry] = await t.kernel.records.history(t.manager, "seats", "a,1");
      expect(entry).toMatchObject({ kind: "succeeded", record: "a,1" });
      expect(Object.keys(entry?.changes ?? {}).toSorted()).toEqual(["role", "since"]);
    });

    test("works for many at once and for approvals", async () => {
      const { rows } = await t.kernel.records.list(t.manager, "seats", {});
      const body = { records: rows.map(({ id, version }) => ({ id, version })), reason };
      const bulk = { ...body, input: { role: "guest" } };
      const { done, failed } = await t.kernel.actions.bulk(t.manager, "seats", "edit", bulk);
      expect({ done, failed }).toEqual({ done: rows.length, failed: 0 });
      const asked = await change("a,1", "owner", t.north);
      if (asked.status !== "pending") throw new Error("not waiting");
      const [waiting] = await t.kernel.approvals.list(t.manager);
      expect(waiting).toMatchObject({ record: "a,1", stale: false, canDecide: true });
      await t.kernel.approvals.decide(t.manager, asked.proposal, true);
      const after = await t.kernel.records.get(t.manager, "seats", "a,1");
      expect(after.values.role).toBe("owner");
    });

    test("stays inside the row scope", async () => {
      const id = await t.create(t.manager, "seats", seat("south", "1", "south"));
      const found = t.kernel.records.get(t.north, "seats", id);
      await expect(found).rejects.toMatchObject({ code: "not_found" });
      await expect(change(id, "x", t.north)).rejects.toMatchObject({ code: "not_found" });
    });

    test("pages are complete", async () => {
      await add(
        target.db,
        "seats",
        Array.from({ length: 30 }, (_, i) => ({ ...seat(`t${i % 3}`, `${i}`, "p"), role: "r" })),
      );
      const ids = [];
      for (let offset = 0; offset < 40; offset += 7) {
        const q = {
          filters: { region: "p" },
          sort: "role",
          dir: "desc",
          limit: 7,
          offset,
        } as const;
        ids.push(...(await t.kernel.records.list(t.manager, "seats", q)).rows.map((r) => r.id));
      }
      expect(ids).toHaveLength(30);
      expect(new Set(ids).size).toBe(30);
    });

    test("can't be edited or linked to", async () => {
      const edit = { fields: ["person"], access: ALL };
      await expect(starts({ seats: { ...seats, edit } })).rejects.toThrow("can't be edited");
      const links = { role: "seats" };
      await expect(starts({ seats, other: { ...seats, links } })).rejects.toThrow(
        "several columns",
      );
      const choices = t.kernel.records.choices(t.manager, "seats");
      await expect(choices).rejects.toMatchObject({ code: "not_found" });
    });
  });

  describe("a view", () => {
    test("is read like a table, in the scope of its own rows", async () => {
      const { rows } = await t.kernel.records.list(t.manager, "open", { sort: "team" });
      expect(rows).toHaveLength(6);
      const { values } = await t.kernel.records.get(t.manager, "open", "a,1");
      expect(values).toMatchObject({ team: "a", role: "owner" });
      const shown = manifest(t.kernel, t.manager).find((r) => r.name === "open");
      expect(shown).toMatchObject({ actions: [], create: null });
    });

    test("needs to be told its key, and can't be changed", async () => {
      const { primaryKey: _, ...rest } = open;
      await expect(starts({ open: rest })).rejects.toThrow("set primaryKey");
      for (const more of [
        { edit: { fields: ["role"], access: ALL } },
        { create: { fields, access: ALL }, columns: fields },
        { archive: { set: { role: "gone" }, access: ALL } },
      ]) {
        await expect(starts({ open: { ...open, ...more } })).rejects.toThrow(
          /can only be read|only (ordinary )?tables/,
        );
      }
    });

    test("is only listed when asked for, also next to a broken one", async () => {
      await target.db.write(async (tx) => {
        await tx.query("CREATE TABLE gone (id integer)");
        await tx.query("CREATE VIEW broken AS SELECT * FROM gone");
        if (target.tables !== "postgres") await tx.query("DROP TABLE gone");
      });
      const names = async (views: boolean) =>
        (await readSchema(target.db, { views })).filter((x) => x.view).map((x) => x.name);
      expect(await names(false)).toEqual([]);
      expect(await names(true)).toContain("north_seats");
    });
  });

  if (target.tables === "postgres" || target.name.includes("Postgres")) {
    test("a materialised view is a view too", async () => {
      await target.db.write((tx) =>
        tx.query(
          "CREATE MATERIALIZED VIEW totals AS SELECT team, count(*) AS n FROM seats GROUP BY 1",
        ),
      );
      const totals = resource({
        ...{ label: "Totals", table: "totals", title: "team", read: ALL },
        ...{ columns: ["team", "n"], primaryKey: "team" },
      });
      const other = await starts({ totals });
      const found = await other.kernel.records.get(other.manager, "totals", "t0");
      expect(found.values).toMatchObject({ n: "10" });
      await other.system.close();
      const edit = { fields: ["n"], access: ALL };
      await expect(starts({ totals: { ...totals, edit } })).rejects.toThrow("can only be read");
    });
  }
});
