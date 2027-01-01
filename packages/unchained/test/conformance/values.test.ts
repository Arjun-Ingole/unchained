import { afterAll, beforeAll, expect, test } from "bun:test";
import { app, type TestApp } from "./app.ts";
import { add, everyDatabase, ODD } from "./databases.ts";

/** Databases may write the same moment in different time zones. */
const instant = (value: unknown) => {
  expect(value).toMatch(/[+-]\d\d:\d\d$/);
  return new Date(value as string).toISOString();
};

everyDatabase((target) => {
  let t: TestApp;
  beforeAll(async () => {
    t = await app(target.db);
  }, 60_000);
  afterAll(() => t?.system.close());
  let n = 0;
  const made = async (input: object) =>
    t.values(await t.create(t.manager, "parcels", { label: `V${++n}`, ...input }));
  const refused = (input: object) => expect(made(input)).rejects.toMatchObject({ code: "invalid" });

  test("numbers keep every digit", async () => {
    const serial = "9007199254740993";
    const row = await made({ serial, price: "1234567890.12", weight: "0.1", pieces: "3" });
    expect(row).toMatchObject({ serial, price: "1234567890.12", weight: 0.1, pieces: 3 });
    expect(await made({ serial: "-9223372036854775808" })).toMatchObject({
      serial: "-9223372036854775808",
    });
    expect(await t.labels({ filters: { serial: { gt: "9007199254740992" } } })).toEqual(["V1"]);
    expect(await t.labels({ filters: { serial: "9007199254740992" } })).toEqual([]);
    expect(await t.labels({ filters: { price: { gte: "1234567890.13" } } })).toEqual([]);
    expect(await t.labels({ filters: { price: "1234567890.120" } })).toEqual(["V1"]);
    expect(await t.labels({ filters: { weight: "0.1" } })).toEqual(["V1"]);
  });

  test("numbers that don't fit are refused, not changed to the nearest that does", async () => {
    await refused({ serial: "9223372036854775808" });
    await refused({ serial: "1.5" });
    await refused({ pieces: "99999999999999999999" });
    await refused({ price: "99999999999999.00" });
    for (const serial of ["abc", "1abc", "", "9223372036854775808", "1e3"]) {
      const list = t.labels({ filters: { serial } });
      await expect(list).rejects.toMatchObject({ code: "invalid" });
      const filters = { serial: { lt: serial } };
      await expect(t.labels({ filters })).rejects.toMatchObject({ code: "invalid" });
    }
  });

  test("dates stay on their day and moments on their instant", async () => {
    const row = await made({ due: "2028-02-29", seen_at: "2026-03-29T02:30:00.123+02:00" });
    expect(row.due).toBe("2028-02-29");
    expect(instant(row.seen_at)).toBe("2026-03-29T00:30:00.123Z");
    const at = "2026-03-29T00:30:00.123Z";
    expect(await t.labels({ filters: { seen_at: at } })).toEqual([row.label]);
    expect(await t.labels({ filters: { seen_at: { lt: at } } })).toEqual([]);
    expect(await t.labels({ filters: { seen_at: { gte: at } } })).toEqual([row.label]);
    expect(await t.labels({ filters: { due: "2028-02-29" } })).toEqual([row.label]);
    expect(await t.labels({ filters: { due: { lt: "2028-02-29" } } })).toEqual([]);
    for (const due of ["2027-02-29", "soon", "0"]) {
      const filters = { due: { gte: due } };
      await expect(t.labels({ filters })).rejects.toMatchObject({ code: "invalid" });
    }
    const whole = await made({ seen_at: "2026-01-02T03:04:10Z" });
    expect(instant(whole.seen_at)).toBe("2026-01-02T03:04:10.000Z");
  });

  test("booleans, JSON and choices keep their type", async () => {
    const details = { a: [1, null, "é"], b: { c: true } };
    const row = await made({ fragile: true, details, status: "on_hold" });
    expect(row).toMatchObject({ fragile: true, details, status: "on_hold" });
    expect((await made({})).fragile).toBe(false);
    expect(await t.labels({ filters: { fragile: "true" } })).toEqual([row.label]);
    expect(await t.labels({ filters: { status: "on_hold" } })).toEqual([row.label]);
    expect((await made({ details: "1" })).details).toBe("1");
    expect((await made({ details: 1 })).details).toBe(1);
  });

  test("text is kept as it was typed", async () => {
    for (const note of [
      "  two  spaces  ",
      "'; DROP TABLE parcels; --",
      "日本 😀 é",
      "a\\b\n%_'\"`",
    ]) {
      const row = await made({ note, [ODD]: note });
      expect(row).toMatchObject({ note, [ODD]: note });
      expect(await t.labels({ filters: { [ODD]: note } })).toEqual([row.label]);
    }
  });

  test("text that is too long is refused, not cut", async () => {
    await refused({ label: "x".repeat(41) });
    expect((await made({ label: "é".repeat(40) })).label).toBe("é".repeat(40));
  });

  test("the database's own defaults, keys and computed values come back", async () => {
    const id = await t.create(t.manager, "parcels", { label: "Defaults" });
    const row = await t.values(id);
    expect(String(row.id)).toBe(id);
    expect(row).toMatchObject({
      ...{ region: "north", status: "waiting", pieces: 1, double_pieces: 2, note: null },
    });
    const code = "Ünder/the %_ 'bridge'";
    expect(await t.create(t.manager, "depots", { code, name: "Bridge", region: "north" })).toBe(
      code,
    );
    expect((await t.kernel.records.get(t.manager, "depots", code)).id).toBe(code);
  });

  test("a missing required value and a duplicate are conflicts that name no value", async () => {
    await made({ label: "Only once" });
    const again = await made({ label: "Only once" }).catch((e) => e);
    expect(again).toMatchObject({ code: "conflict" });
    expect(again.message).not.toContain("Only once");
    const link = made({ depot: "nowhere" });
    await expect(link).rejects.toMatchObject({ code: "invalid" });
  });

  test("custom SQL binds the values it is given", async () => {
    await add(target.db, "depots", [{ code: "B1", name: "It's `\"$1? %", region: "north" }]);
    await target.db.write(async (tx) => {
      const { sqlTag } = await import("../../src/db/types.ts");
      const sql = sqlTag(tx);
      const big = 2 ** 53;
      await sql`UPDATE parcels SET serial = ${big}, note = ${null}, fragile = ${true},
                seen_at = ${new Date("2026-05-06T07:08:09.123Z")} WHERE label = ${"Only once"}`;
      const rows = await sql`SELECT name FROM depots WHERE name = ${"It's `\"$1? %"}
                             AND region = ${"north"} AND ${1} = ${1}`;
      expect(rows).toEqual([{ name: "It's `\"$1? %" }]);
    });
    const { rows } = await t.kernel.records.list(t.manager, "parcels", {
      filters: { label: "Only once" },
    });
    expect(rows[0]?.values).toMatchObject({
      ...{ serial: "9007199254740992", note: null, fragile: true },
    });
    expect(instant(rows[0]?.values.seen_at)).toBe("2026-05-06T07:08:09.123Z");
  });
});
