import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { judge, limitsOf } from "../../src/core/scope.ts";
import {
  readSchema,
  type Scope,
  type ScopeCondition,
  type ScopeRule,
  type ScopeValue,
} from "../../src/index.ts";
import { app, parcels, REASON, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

/*
 * A scope has to mean the same everywhere. The rows, the scopes and what each should find are made
 * here, without a database. Every database then has to agree with that, in everything that reads
 * and in everything that saves.
 */

type Values = Record<string, string | boolean | null>;
/** Columns of each kind, with values that databases are known to mix up. */
const POOL: Record<string, (string | boolean | null)[]> = {
  region: ["north", "North", "north ", "nörth", "n%rth", "10", "", "a' OR 1=1 --"],
  note: [null, "", "x", "X", " ", "0", "null"],
  status: ["waiting", "on_hold", "sent"],
  price: [null, "0.00", "9.99", "10.00", "10.01", "-5.00", "1234567890.12"],
  serial: [null, "9", "10", "9007199254740993", "9007199254740992", "-1"],
  pieces: ["0", "9", "10", "100"],
  fragile: [true, false],
  due: [null, "2026-01-09", "2026-01-10", "2026-01-31", "2026-02-01"],
  seen_at: [
    ...[null, "2026-01-10T00:00:00.000Z", "2026-01-10T00:00:00.001Z"],
    "2026-01-09T23:59:59.999Z",
  ],
};
const ORDERED = ["price", "serial", "pieces", "due", "seen_at"];
const NUMBERS = ["price", "serial", "pieces"];

/** The same numbers every time, so that a failure can be repeated. */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)] as T;
  return { next, pick };
}

/** Compares as a person would. Money in cents, large numbers exactly, dates as text. */
function order(column: string, a: string, b: string): number {
  if (!NUMBERS.includes(column)) return a < b ? -1 : a > b ? 1 : 0;
  const cents = (text: string) => {
    const [whole = "0", part = ""] = text.replace("-", "").split(".");
    const n = BigInt(whole) * 100n + BigInt(part.padEnd(2, "0"));
    return text.startsWith("-") ? -n : n;
  };
  return cents(a) < cents(b) ? -1 : cents(a) > cents(b) ? 1 : 0;
}
function meets(column: string, value: string | boolean | null, c: ScopeValue | ScopeCondition) {
  const all: ScopeCondition = typeof c === "object" ? c : { is: c };
  return Object.entries(all).every(([op, wanted]) => {
    const isEmpty =
      value === null || (column === "note" || column === "region" ? value === "" : false);
    if (op === "empty") return isEmpty;
    if (op === "filled") return !isEmpty;
    if (value === null) return op === "not";
    const text = String(value);
    if (op === "in")
      return (wanted as ScopeValue[]).some((w) => order(column, text, String(w)) === 0);
    const at = order(column, text, String(wanted));
    return { is: at === 0, not: at !== 0, gt: at > 0, gte: at >= 0, lt: at < 0, lte: at <= 0 }[op];
  });
}
const inside = (row: Values, scope: Scope): boolean =>
  scope !== null &&
  [scope]
    .flat()
    .some((rule) => Object.entries(rule).every(([col, c]) => meets(col, row[col] ?? null, c)));

function makeCondition({ next, pick }: ReturnType<typeof random>, column: string) {
  const values = (POOL[column] ?? []).filter((v) => v !== null);
  const value = () => pick(values) as ScopeValue;
  if (next() < 0.3) return value();
  if (column === "fragile") return { is: value() };
  const operators = ["not", "in", "empty", "filled"];
  if (column === "due" || column === "seen_at") operators.splice(0, 2);
  if (ORDERED.includes(column)) operators.push("gte", "lt", "gte", "lt");
  // The operators a moment has are the ones that filters have for it.
  if (ORDERED.includes(column) && column !== "seen_at") operators.push("gt", "lte");
  const condition: Record<string, unknown> = {};
  for (let i = next() < 0.3 ? 2 : 1; i > 0; i--) {
    const op = pick(operators);
    if (op === "empty" || op === "filled") condition[op] = true;
    else condition[op] = op === "in" ? [value(), value()] : value();
  }
  return condition as ScopeCondition;
}
function makeScope(r: ReturnType<typeof random>): ScopeRule | ScopeRule[] {
  const rule = () => {
    const columns = Array.from({ length: 1 + Math.floor(r.next() * 2) }, () =>
      r.pick(Object.keys(POOL)),
    );
    return Object.fromEntries(columns.map((c) => [c, makeCondition(r, c)])) as ScopeRule;
  };
  return r.next() < 0.5 ? rule() : Array.from({ length: 2 }, rule);
}
const makeRow = ({ pick }: ReturnType<typeof random>): Values =>
  Object.fromEntries(Object.entries(POOL).map(([col, values]) => [col, pick(values)]));

const SCOPES = Array.from({ length: 120 }, (_, i) => makeScope(random(i + 1)));
const ROWS = Array.from({ length: 60 }, (_, i) => makeRow(random(1000 + i)));

everyDatabase((target) => {
  let t: TestApp;
  /** The scope of everyone who isn't a manager. */
  let scope: Scope = null;
  beforeAll(async () => {
    t = await app(target.db, (def) => ({
      ...def,
      resources: {
        ...def.resources,
        parcels: {
          ...parcels,
          links: {},
          scope: (h) => (h.roles.includes("manager") ? {} : scope),
        },
      },
    }));
    const moment = (v: unknown) =>
      target.tables === "postgres"
        ? v
        : typeof v === "string"
          ? v.replace("T", " ").slice(0, -1)
          : v;
    await add(
      target.db,
      "parcels",
      ROWS.map((row, i) => ({
        ...row,
        label: `R${i}`,
        fragile: target.tables === "postgres" ? row.fragile : row.fragile ? 1 : 0,
        seen_at: moment(row.seen_at),
      })),
    );
  }, 60_000);
  afterAll(() => t?.system.close());
  const labels = (rows: { values: Record<string, unknown> }[]) =>
    rows.map((r) => String(r.values.label)).toSorted();
  const wanted = (s: Scope) => ROWS.flatMap((row, i) => (inside(row, s) ? `R${i}` : [])).toSorted();
  const q = { filters: { label: { contains: "R" } } };

  test("every way of reading finds exactly the rows that the scope describes", async () => {
    const wrong: unknown[] = [];
    for (const s of SCOPES) {
      scope = s;
      const should = wanted(s);
      const { rows } = await t.kernel.records.list(t.north, "parcels", { ...q, limit: 100 });
      const found = labels(rows);
      const { count } = await t.kernel.records.count(t.north, "parcels", q);
      const sum = { ...q, measure: "count" } as const;
      const [total] = (await t.kernel.records.aggregate(t.north, "parcels", sum)).rows;
      if (found.join() !== should.join() || count !== should.length)
        wrong.push({ s, found, should });
      if (Number(total?.value) !== should.length) wrong.push({ s, total });
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  test("a record outside it can't be opened, found, picked or changed", async () => {
    const all = (await t.kernel.records.list(t.manager, "parcels", { ...q, limit: 100 })).rows;
    for (const s of SCOPES.slice(0, 12)) {
      scope = s;
      const should = new Set(wanted(s));
      for (const { id, version, values } of all.slice(0, 15)) {
        const label = String(values.label);
        const open = () => t.kernel.records.get(t.north, "parcels", id);
        const body = { version, reason: REASON, input: { label } };
        const edit = () => t.kernel.actions.run(t.north, "parcels", id, "edit", body);
        const { found } = await t.kernel.search.all(t.north, label);
        const choices = await t.kernel.records.choices(t.north, "parcels", label);
        const seen = [found, choices].map((x) => x.some((r) => r.id === id));
        if (should.has(label)) {
          expect((await open()).id).toBe(id);
          expect(seen).toEqual([true, true]);
        } else {
          await expect(open()).rejects.toMatchObject({ code: "not_found" });
          await expect(edit()).rejects.toMatchObject({ code: "not_found" });
          expect(seen).toEqual([false, false]);
        }
      }
    }
  }, 60_000);

  test("a new record is only saved if it is inside", async () => {
    const r = random(77);
    let saved = 0;
    for (const [i, s] of SCOPES.slice(0, 60).entries()) {
      scope = s;
      const row = makeRow(r);
      const input = { ...row, label: `N${i}` };
      const made = await t.create(t.north, "parcels", input).then(
        () => true,
        (e) => {
          expect(e).toMatchObject({ code: "forbidden" });
          return false;
        },
      );
      expect({ s, row, made }).toEqual({ s, row, made: inside(row, s) });
      const kept = await t.labels({ filters: { label: `N${i}` } });
      expect(kept).toHaveLength(made ? 1 : 0);
      if (made) saved++;
    }
    // Both answers were tried often enough to mean something.
    expect(saved).toBeGreaterThan(5);
    expect(saved).toBeLessThan(55);
  }, 60_000);

  test("an edit can't move a record out, and leaves it as it was", async () => {
    const r = random(99);
    const done = { moved: 0, refused: 0 };
    for (const [i, s] of SCOPES.slice(60).entries()) {
      const before = ROWS.find((row) => inside(row, s));
      if (!before) continue;
      scope = {};
      const id = await t.create(t.manager, "parcels", { ...before, label: `E${i}` });
      scope = s;
      // Mostly a column that the scope is about.
      const column = r.pick([s].flat().flatMap((rule) => Object.keys(rule)));
      const value = r.pick(POOL[column] ?? []);
      const after = { ...before, [column]: value };
      const { version } = await t.kernel.records.get(t.north, "parcels", id);
      const body = { version, reason: REASON, input: { [column]: value } };
      const edit = t.kernel.actions.run(t.north, "parcels", id, "edit", body);
      if (inside(after, s)) {
        await edit;
        done.moved++;
      } else {
        await expect(edit).rejects.toMatchObject({ code: "forbidden" });
        expect((await t.kernel.records.get(t.manager, "parcels", id)).version).toBe(version);
        done.refused++;
      }
    }
    expect(Math.min(done.moved, done.refused)).toBeGreaterThan(5);
  }, 60_000);

  test("an early answer never contradicts the database", async () => {
    const r = t.kernel.app.resources.get("parcels");
    if (!r) throw new Error("no parcels");
    const sure = { yes: 0, no: 0, unsure: 0 };
    const { rows } = await t.kernel.records.list(t.manager, "parcels", { ...q, limit: 100 });
    for (const s of SCOPES) {
      scope = s;
      const limits = limitsOf(r, t.north);
      for (const { values } of rows) {
        const row = ROWS[Number(String(values.label).slice(1))] as Values;
        // As the database returned it, and as a form would send it.
        for (const given of [values, row]) {
          const verdict = judge(limits, given);
          if (verdict !== null)
            expect({ s, row, verdict }).toEqual({ s, row, verdict: inside(row, s) });
          sure[verdict === null ? "unsure" : verdict ? "yes" : "no"]++;
        }
      }
    }
    expect(sure.yes).toBeGreaterThan(500);
    expect(sure.no).toBeGreaterThan(500);
  });

  describe("a scope that isn't complete", () => {
    const count = async (s: unknown) => {
      scope = s as Scope;
      return (await t.kernel.records.count(t.north, "parcels")).count;
    };

    test("matches nothing", async () => {
      const missing = undefined as unknown as string;
      const nothing: unknown[] = [
        ...[null, undefined, [], [null], { region: missing }, { region: null }, { region: {} }],
        ...[{ region: { in: [] } }, { region: { in: [missing] } }, { region: { not: missing } }],
        ...[{ price: { gte: missing } }, { note: { empty: false } }],
        ...[{ region: "north", price: { lt: missing } }, [{ region: missing }, { price: {} }]],
      ];
      for (const s of nothing) {
        expect({ s, n: await count(s) }).toEqual({ s, n: 0 });
        const make = t.create(t.north, "parcels", { label: "Nowhere", region: "north" });
        await expect(make).rejects.toMatchObject({ code: "forbidden" });
      }
      const north = await count({ region: "north" });
      expect(north).toBeGreaterThan(0);
      // The other rule still holds.
      expect(await count([{ region: missing }, { region: "north" }])).toBe(north);
      expect(await count({ region: { in: [missing, "north"] } })).toBe(north);
    });

    test("stops with an error if it can't be understood", async () => {
      const wrong: unknown[] = [
        ...[{ nope: "x" }, { region: { like: "n" } }, { region: { contains: "n" } }],
        ...[{ region: { gt: "a" } }, { status: { lt: "sent" } }, { region: ["north"] }],
        ...[{ price: { lt: "NaN" } }, { price: { lt: Number.NaN } }, { price: { gt: -1 / 0 } }],
        ...[{ price: { lt: "1 OR 1=1" } }, { due: { lt: "today" } }, { due: { lt: "infinity" } }],
        ...[{ region: { in: "north" } }, { region: { is: ["north"] } }, { region: { is: {} } }],
        ...[{ fragile: "maybe" }, { due: { gte: "2026-02-31" } }],
      ];
      for (const s of wrong) {
        scope = s as Scope;
        for (const go of [
          () => t.kernel.records.list(t.north, "parcels"),
          () => t.kernel.records.get(t.north, "parcels", "1"),
          () =>
            t.kernel.actions.create(t.north, "parcels", {
              ...{ input: { label: "Wrong" }, reason: REASON },
            }),
        ]) {
          const [done] = await Promise.allSettled([go()]);
          expect({ s, status: done?.status }).toEqual({ s, status: "rejected" });
        }
      }
      expect(await t.labels({ filters: { label: "Wrong" } })).toEqual([]);
    });

    test("doesn't exclude a choice that doesn't exist, which would exclude nothing", async () => {
      if (target.tables === "sqlite") return; // It has no type for choices.
      scope = { status: { not: "snet" } };
      await expect(t.kernel.records.list(t.north, "parcels")).rejects.toThrow("its choices");
    });
  });

  test("new records get what the scope leaves no choice about", async () => {
    scope = { region: "10", fragile: true, pieces: { is: 9 }, price: { lt: 10 } };
    const id = await t.create(t.north, "parcels", { label: "Fixed", price: "3" });
    expect(await t.values(id)).toMatchObject({ region: "10", fragile: true, pieces: 9 });
    // Without a price nobody knows that it is below 10.
    const none = t.create(t.north, "parcels", { label: "No price" });
    await expect(none).rejects.toMatchObject({ code: "forbidden" });
    // With two ways to be inside, nothing is filled in.
    scope = [{ region: "10" }, { fragile: true }];
    const either = t.create(t.north, "parcels", { label: "Neither" });
    await expect(either).rejects.toMatchObject({ code: "forbidden" });
    await t.create(t.north, "parcels", { label: "Either", fragile: true });
  });

  test("nobody is sure about decimals that the column rounds away", async () => {
    const r = t.kernel.app.resources.get("parcels");
    if (!r) throw new Error("no parcels");
    const inside = (s: Scope, values: object) => {
      scope = s;
      return judge(limitsOf(r, t.north), values as Record<string, unknown>);
    };
    const keeps = target.tables !== "sqlite";
    for (const price of ["99.999", "99.995", "99.994"]) {
      // SQLite refuses these, so there it doesn't matter.
      if (keeps) expect(inside({ price: { lt: 100 } }, { price })).toBeNull();
      const made = t.create(t.north, "parcels", { label: `Near ${price}`, price });
      const [done] = await Promise.allSettled([made]);
      const kept = (await t.labels({ filters: { label: `Near ${price}`, price: { gte: "100" } } }))
        .length;
      expect({ price, kept }).toEqual({ price, kept: 0 });
      expect(done?.status).toBe(keeps && price === "99.994" ? "fulfilled" : "rejected");
    }
    expect(inside({ price: { lt: 100 } }, { price: "99.990" })).toBe(true);
    // Also where the limit itself is what was typed.
    if (keeps) expect(inside({ price: { lte: "99.999" } }, { price: "99.999" })).toBeNull();
    const moment = "2026-01-09T23:59:59.9999999Z";
    const day = { seen_at: { lt: "2026-01-10" } };
    if (keeps) expect(inside(day, { seen_at: moment })).toBeNull();
    expect(inside(day, { seen_at: "2026-01-09T23:59:59.999999Z" })).toBe(true);
  });

  test("how many decimals a column keeps is read from the database", async () => {
    if (target.tables === "sqlite") return; // It never rounds.
    const seconds = target.tables === "postgres" ? "timestamp" : "datetime";
    await target.db.write((tx) =>
      tx.query(`CREATE TABLE kept (a numeric(6,1), b numeric(6,0), c ${seconds}(0), d ${seconds}(3),
        e integer, f varchar(9))`),
    );
    const kept = (await readSchema(target.db)).find((x) => x.name === "kept");
    expect(kept?.columns.map((c) => c.scale)).toEqual([1, 0, 0, 3, undefined, undefined]);
    if (target.tables !== "postgres") return;
    await target.db.write((tx) =>
      tx.query("CREATE TABLE free (a numeric, b numeric(6,-2), c timestamptz)"),
    );
    const free = (await readSchema(target.db)).find((x) => x.name === "free");
    expect(free?.columns.map((c) => c.scale)).toEqual([undefined, -2, 6]);
  });

  test("a long list of values works", async () => {
    scope = { region: { in: [...Array.from({ length: 3000 }, (_, i) => `r${i}`), "north"] } };
    const some = (await t.kernel.records.count(t.north, "parcels")).count;
    scope = { region: "north" };
    expect(some).toBe((await t.kernel.records.count(t.north, "parcels")).count);
  });
});
