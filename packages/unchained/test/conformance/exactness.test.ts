import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { judge, limitsOf } from "../../src/core/scope.ts";
import { action, type ResourceDef, resource, type Scope } from "../../src/index.ts";
import { app, depots, parcels, REASON, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

/*
 * What lets people through by naming a text has to mean that text alone: the operators of a scope,
 * the steps of a related list and the records an action takes. These columns call more than that
 * equal wherever a database can.
 */

const TEXTS = ["north", "NORTH", "North", "nörth", "no\u0308rth", "north ", " north", "north-"];
const pick = action({
  ...{ label: "Pick", description: "Takes a depot.", access: ["manager"] },
  input: z.object({ to: z.string() }),
  links: { to: "depots" },
  run: ({ input, update }) => update({ note: `to ${input.to}` }),
});

everyDatabase((target) => {
  let t: TestApp;
  let scope: Scope = null;
  const resources: Record<string, ResourceDef> = {
    parcels: { ...parcels, actions: { pick }, scope: undefined } as never,
    limited: resource({
      ...{ label: "Limited", table: "parcels", title: "label", read: ["manager", "north"] },
      columns: ["label", "region", "note"],
      scope: () => scope,
    }),
    depots: {
      ...depots,
      scope: (h): Scope => (h.roles.includes("manager") ? {} : { region: "north" }),
      related: [{ path: ["parcels"] }],
    },
    // Joins a parcel's depot to the others through a table without foreign keys of its own.
    stays: resource({
      ...{ label: "Stays", table: "stays", title: "id", read: ["manager", "north"] },
      ...{ columns: ["depot", "parcel"], links: { depot: "depots", parcel: "parcels" } },
    }),
  };
  const ids: string[] = [];
  beforeAll(async () => {
    const loose = {
      postgres: "citext",
      mysql: "varchar(40)",
      sqlite: "varchar(40) COLLATE NOCASE",
    }[target.tables];
    await target.db.write((tx) =>
      tx.query(`CREATE TABLE stays (id integer PRIMARY KEY, depot ${loose}, parcel bigint)`),
    );
    await add(
      target.db,
      "parcels",
      [...TEXTS, null, ""].map((text, i) => ({
        ...{ label: `T${i}`, note: text, region: text ?? "none" },
      })),
    );
    await add(target.db, "depots", [
      { code: "Dock", name: "Dock", region: "north" },
      { code: "Pier", name: "Pier", region: "NORTH" },
    ]);
    resources.parcels = {
      ...(resources.parcels as ResourceDef),
      related: [{ path: ["stays", "depot"] }],
    };
    t = await app(target.db, (def) => ({ ...def, resources, endpoints: {} }));
    for (let i = 0; i < TEXTS.length; i++) {
      const filters = { label: `T${i}` };
      const { rows } = await t.kernel.records.list(t.manager, "parcels", { filters });
      ids.push(rows[0]?.id as string);
    }
  }, 60_000);
  afterAll(() => t?.system.close());

  describe("a scope", () => {
    const through = async (s: Scope) => {
      scope = s;
      const { rows } = await t.kernel.records.list(t.north, "limited", { limit: 100 });
      const r = t.kernel.app.resources.get("limited");
      if (!r) throw new Error("no resource");
      // The early answer, with what is in every row, has to agree as far as it is sure.
      const { rows: all } = await t.kernel.records.list(t.manager, "parcels", { limit: 100 });
      for (const { values } of all) {
        const verdict = judge(limitsOf(r, t.north), values);
        const inside = rows.some((x) => x.values.label === values.label);
        expect({ s, row: values.label, verdict }).toEqual({
          s,
          row: values.label,
          verdict: inside,
        });
      }
      return rows.map((x) => String(x.values.label)).toSorted();
    };
    const all = [...TEXTS, null, ""].map((_, i) => `T${i}`);

    test("of one text, a list of them or several rules lets through those alone", async () => {
      for (const column of ["region", "note"]) {
        for (const [i, text] of TEXTS.entries()) {
          expect(await through({ [column]: text })).toEqual([`T${i}`]);
          expect(await through({ [column]: { in: [text] } })).toEqual([`T${i}`]);
          const other = TEXTS[(i + 1) % TEXTS.length] as string;
          const both = [`T${i}`, `T${TEXTS.indexOf(other)}`].toSorted();
          expect(await through({ [column]: { in: [text, other] } })).toEqual(both);
          expect(await through([{ [column]: text }, { [column]: other }])).toEqual(both);
        }
      }
    });

    test("that excludes a text leaves out exactly what naming it lets in", async () => {
      for (const column of ["region", "note"]) {
        for (const text of [...TEXTS, "nowhere", ""]) {
          const only = await through({ [column]: text });
          const others = await through({ [column]: { not: text } });
          expect([...only, ...others].toSorted()).toEqual(all.toSorted());
          expect(only.filter((x) => others.includes(x))).toEqual([]);
          expect(await through({ [column]: { is: text, not: text } })).toEqual([]);
        }
      }
    });
  });

  test("a filter that excludes a text does the same", async () => {
    for (const note of [...TEXTS, ""]) {
      const only = await t.labels({ filters: { note } });
      const others = await t.labels({ filters: { note: { not: note } } });
      expect(only).toHaveLength(1);
      expect(others).toHaveLength(all().length - 1);
      expect(others).not.toContain(only[0] as string);
    }
  });
  const all = () => [...TEXTS, null, ""];

  test("an action takes a record by its own key, not by one that is called equal", async () => {
    const run = async (who: typeof t.manager, to: string) => {
      const id = ids[0] as string;
      const { version } = await t.kernel.records.get(t.manager, "parcels", id);
      const body = { version, reason: REASON, input: { to } };
      return t.kernel.actions.run(who, "parcels", id, "pick", body);
    };
    for (const wrong of ["dock", "DOCK", "Dock ", "Döck"]) {
      await expect(run(t.manager, wrong)).rejects.toThrow("not found, or you don't have access");
    }
    expect((await run(t.manager, "Dock")).status).toBe("done");
  });

  test("related lists follow a key as it is written, inside the person's own rows", async () => {
    const [a = "", b = "", c = ""] = ids;
    await add(target.db, "stays", [
      { id: 1, depot: "Dock", parcel: a },
      { id: 2, depot: "dock", parcel: b },
      { id: 3, depot: "Pier", parcel: c },
    ]);
    const lead = async (who: typeof t.manager, id: string) => {
      const [way] = await t.kernel.records.related(who, "parcels", id);
      if (!way?.filters) return [];
      const { rows } = await t.kernel.records.list(who, "depots", { filters: way.filters });
      return rows.map((r) => r.id);
    };
    expect(await lead(t.manager, a)).toEqual(["Dock"]);
    // The database may call this the same key. Nobody would say so who reads it.
    expect(await lead(t.manager, b)).toEqual([]);
    expect(await lead(t.manager, c)).toEqual(["Pier"]);
    // The region of that one is "NORTH", and theirs is "north".
    expect([await lead(t.north, a), await lead(t.north, c)]).toEqual([["Dock"], []]);
  });

  if (target.tables !== "postgres") return;

  test("types made from others keep to it, also where nobody can be sure beforehand", async () => {
    await target.db.write(async (tx) => {
      await tx.query("CREATE DOMAIN any_case AS citext");
      await tx.query(`CREATE TABLE derived (id integer PRIMARY KEY, d any_case, c char(8),
        u uuid, e parcel_status)`);
      await tx.query(`INSERT INTO derived VALUES
        (1, 'north', 'north', 'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11', 'sent'),
        (2, 'NORTH', 'NORTH', NULL, 'waiting'), (3, NULL, NULL, NULL, 'on_hold')`);
    });
    const columns = ["d", "c", "u", "e"];
    const derived = resource({
      ...{ label: "Derived", table: "derived", title: "id", read: ["manager"], columns },
      scope: () => scope,
    });
    const other = await app(target.db, (def) => ({
      ...def,
      resources: { derived },
      endpoints: {},
    }));
    const r = other.kernel.app.resources.get("derived");
    if (!r) throw new Error("no resource");
    const rows = async (s: Scope) => {
      scope = {};
      const everything = (await other.kernel.records.list(other.manager, "derived")).rows;
      scope = s;
      const found = (await other.kernel.records.list(other.manager, "derived")).rows;
      for (const { id, values } of everything) {
        const verdict = judge(limitsOf(r, other.manager), values);
        if (verdict !== null)
          expect({ s, id, verdict }).toEqual({ s, id, verdict: found.some((x) => x.id === id) });
      }
      return found.map((x) => x.id).toSorted();
    };
    for (const column of ["d", "c"]) {
      expect(await rows({ [column]: { in: ["north", "North"] } })).toEqual(["1"]);
      expect(await rows({ [column]: { not: "north" } })).toEqual(["2", "3"]);
      expect(await rows({ [column]: { not: "North" } })).toEqual(["1", "2", "3"]);
    }
    // One value, whichever way it is written, and so are the spaces that fill up a char.
    const low = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
    for (const u of [low, low.toUpperCase()]) {
      expect(await rows({ u })).toEqual(["1"]);
      expect(await rows({ u: { not: u } })).toEqual(["2", "3"]);
    }
    expect(await rows({ c: { not: "north   " } })).toEqual(["2", "3"]);
    expect(await rows({ e: { not: "sent" } })).toEqual(["2", "3"]);
    await other.system.close();
  });
});
