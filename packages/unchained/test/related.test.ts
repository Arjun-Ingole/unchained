import { beforeAll, describe, expect, test } from "bun:test";
import type { Filters } from "../src/core/filters.ts";
import { manifest } from "../src/core/manifest.ts";
import { pglite } from "../src/db/pglite.ts";
import { type Human, Kernel, type ResourceDef, resource } from "../src/index.ts";
import { emptyDatabase } from "./empty-database.ts";
import { SECRET } from "./setup.ts";

const TABLES = `
CREATE TABLE teams (id int PRIMARY KEY, name text NOT NULL, region text NOT NULL);
CREATE TABLE people (id int PRIMARY KEY, name text NOT NULL, team_id int REFERENCES teams);
CREATE TABLE members (person_id int, team_id int, PRIMARY KEY (person_id, team_id));
CREATE TABLE bills (id int PRIMARY KEY, number text, team_id int, secret text);
CREATE TABLE moves (id int PRIMARY KEY, name text, sender_id int, receiver_id int);
INSERT INTO teams VALUES (1, 'Red', 'north'), (2, 'Blue', 'south'), (3, 'Green', 'north');
INSERT INTO people VALUES (1, 'Ann', 1), (2, 'Ben', 2), (3, 'Cleo', NULL);
INSERT INTO members VALUES (1, 1), (1, 2), (1, 3), (2, 2);
INSERT INTO bills VALUES (1, 'B1', 1), (2, 'B2', 1), (3, 'B3', 2), (4, 'B4', 3);
INSERT INTO moves VALUES (1, 'M1', 1, 2);
INSERT INTO teams SELECT n, 'T' || n, 'north' FROM generate_series(100, 250) n;
INSERT INTO members SELECT 3, n FROM generate_series(100, 250) n;
`;
const READ = ["all", "north", "no_teams"];
const defs = (related: ResourceDef["related"] = []): Record<string, ResourceDef> => ({
  people: resource({
    ...{ label: "People", table: "people", title: "name", read: READ, related },
    ...{ columns: ["name", "team_id"], links: { team_id: "teams" } },
  }),
  teams: resource({
    ...{ label: "Teams", table: "teams", title: "name", columns: ["name", "region"] },
    read: ["all", "north"],
    scope: (h) => (h.roles.includes("north") ? { region: "north" } : {}) as Record<string, string>,
  }),
  members: resource({
    ...{ label: "Members", table: "members", title: "team_id", read: READ },
    columns: ["person_id", "team_id"],
    links: { person_id: "people", team_id: "teams" },
  }),
  bills: resource({
    ...{ label: "Bills", table: "bills", title: "number", read: READ },
    ...{ columns: ["number", "team_id", "secret"], sensitive: { secret: ["all"] } },
    links: { team_id: "teams" },
  }),
  moves: resource({
    ...{ label: "Moves", table: "moves", title: "name", read: READ },
    columns: ["name", "sender_id", "receiver_id"],
    links: { sender_id: "people", receiver_id: "people" },
  }),
});

let start: (related: ResourceDef["related"]) => Promise<Kernel>;
beforeAll(async () => {
  const pg = await emptyDatabase();
  await pg.exec(TABLES);
  const [main, system] = [pglite(pg), pglite(await emptyDatabase())];
  start = (related) =>
    Kernel.create(
      { name: "Teams", databases: { main }, resources: defs(related), auditors: [] },
      { system, secret: SECRET },
    );
});
const people = new Map<string, Human>();
const person = (role: string) => people.get(role) as Human;

describe("lists of related records", () => {
  let kernel: Kernel;
  beforeAll(async () => {
    kernel = await start([
      { path: ["team_id", "bills"], label: "Team bills", columns: ["number"] },
      { path: ["members", "team_id"] },
      { path: ["members", "team_id", "bills"] },
      { path: ["moves.receiver_id"], label: "Received" },
    ]);
    for (const role of READ) {
      const email = `${role}@test.test`;
      await kernel.store.people.upsert({ email, name: role, roles: [role] });
      people.set(role, (await kernel.store.people.byEmail(email)) as Human);
    }
  });
  const ways = (role: string, id: string) => kernel.records.related(person(role), "people", id);
  const titles = async (role: string, resource: string, filters: Filters | null | undefined) => {
    if (!filters) return [];
    const { rows } = await kernel.records.list(person(role), resource, { filters });
    return rows.map((r) => r.values[resource === "bills" ? "number" : "name"]);
  };

  test("go through a link, a table that joins two, or both", async () => {
    const [bills, teams, all] = await ways("all", "1");
    expect(bills?.filters).toEqual({ team_id: "1" });
    expect(await titles("all", "bills", bills?.filters)).toEqual(["B1", "B2"]);
    expect(await titles("all", "teams", teams?.filters)).toEqual(["Red", "Blue", "Green"]);
    expect(await titles("all", "bills", all?.filters)).toEqual(["B1", "B2", "B3", "B4"]);
  });

  test("are empty where there is nothing to follow", async () => {
    const [bills] = await ways("all", "3");
    expect(bills).toEqual({ filters: null, more: false });
  });

  test("don't go through a record outside someone's own rows", async () => {
    // The team of person 2 is in the south, although its bills have no scope of their own.
    const [bills, , all] = await ways("north", "2");
    expect([bills?.filters, all?.filters]).toEqual([null, null]);
    const [, , mine] = await ways("north", "1");
    expect(await titles("north", "bills", mine?.filters)).toEqual(["B1", "B2", "B4"]);
  });

  test("don't go through a resource someone may not read", async () => {
    const [bills, teams, all, moves] = await ways("no_teams", "1");
    expect([bills, teams, all]).toEqual([null, null, null]);
    expect(moves?.filters).toEqual({ receiver_id: "1" });
    const people = manifest(kernel, person("no_teams")).find((r) => r.name === "people");
    expect(people?.related.map((x) => x.label)).toEqual(["Received", "Members", "Moves"]);
  });

  test("of a record someone can't see are refused", async () => {
    await expect(kernel.records.related(person("north"), "teams", "2")).rejects.toThrow();
    await expect(kernel.records.related(person("no_teams"), "teams", "1")).rejects.toThrow();
  });

  test("say when there is more than could be followed", async () => {
    const [, teams, all] = await ways("all", "3");
    expect(teams?.more).toBe(true);
    expect(all?.more).toBe(true);
    const id = teams?.filters?.id as { in: string[] };
    expect(id.in).toHaveLength(100);
  });

  test("come first, in the order of the definition, and only once", () => {
    const people = manifest(kernel, person("all")).find((r) => r.name === "people");
    expect(people?.related.map((x) => [x.label, x.column ?? x.at, x.through])).toEqual([
      ["Team bills", 0, "team_id"],
      ["Teams", 1, undefined],
      ["Bills", 2, undefined],
      ["Received", "receiver_id", undefined],
      ["Members", "person_id", undefined],
      ["Moves", "sender_id", undefined],
    ]);
  });
});

test("a path that leads nowhere stops the app from starting", async () => {
  const refused = (path: string[], columns?: string[]) =>
    expect(start([{ path, ...(columns ? { columns } : {}) }])).rejects;
  await refused(["nothing"]).toThrow("neither a link");
  await refused(["bills"]).toThrow(`doesn't link to "people"`);
  await refused(["moves"]).toThrow("several links");
  await refused(["moves.name"]).toThrow("doesn't link");
  await refused(["team_id"]).toThrow("more than one link");
  await refused([]).toThrow("more than one link");
  await refused(["team_id", "bills"], ["secret"]).toThrow("is sensitive");
  await refused(["team_id", "bills"], ["nope"]).toThrow("has no column");
});
