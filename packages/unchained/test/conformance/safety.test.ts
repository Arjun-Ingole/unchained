import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { app, parcels, REASON, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

everyDatabase((target) => {
  let t: TestApp;
  /** The same app on another server, with its own connections to the same tables. */
  let second: TestApp;
  beforeAll(async () => {
    t = await app(target.db);
    second = await app(target.other);
  }, 60_000);
  afterAll(async () => {
    await Promise.all([t?.system.close(), second?.system.close()]);
  });
  let n = 0;
  const parcel = (input: object = {}) =>
    t.create(t.manager, "parcels", { label: `S${++n}`, ...input });
  const note = async (id: string) => (await t.values(id)).note;

  describe("reading", () => {
    test("can't write, whatever the SQL says", async () => {
      const id = await parcel({ note: "original" });
      await expect(t.kernel.endpoints.call(t.manager, "sneaky", {})).rejects.toThrow();
      const { ident } = target.db.dialect;
      for (const sql of [
        "UPDATE parcels SET note = 'x'",
        "DELETE FROM parcels",
        `INSERT INTO depots (code, name, region) VALUES ('x', 'x', 'x')`,
        "CREATE TABLE made_by_a_read (a int)",
        `DROP TABLE ${ident("depots")}`,
      ]) {
        await expect(target.db.read((tx) => tx.query(sql))).rejects.toThrow();
      }
      expect(await note(id)).toBe("original");
    });

    test("leaves the connection able to write afterwards, and the other way around", async () => {
      const id = await parcel();
      for (let i = 0; i < 12; i++) {
        await t.run(t.manager, id, "edit", { note: `round ${i}` });
        const sql = "UPDATE parcels SET note = 'x'";
        await expect(target.db.read((tx) => tx.query(sql))).rejects.toThrow();
      }
      expect(await note(id)).toBe("round 11");
    });
  });

  describe("a row scope", () => {
    test("never matches a value that only looks the same", async () => {
      const names = ["North", "NORTH", "north ", "nörth", "n\u00f6rth"];
      await add(
        target.db,
        "parcels",
        names.slice(0, 4).map((region, i) => ({ label: `R${i}`, region })),
      );
      const mine = await parcel({ region: "north" });
      const { rows } = await t.kernel.records.list(t.north, "parcels", { limit: 100 });
      expect(new Set(rows.map((r) => r.values.region))).toEqual(new Set(["north"]));
      expect(rows.some((r) => r.id === mine)).toBe(true);
      const all = await t.kernel.records.list(t.manager, "parcels", { search: "R" });
      for (const r of all.rows.filter((r) => names.includes(String(r.values.region)))) {
        const open = t.kernel.records.get(t.north, "parcels", r.id);
        await expect(open).rejects.toMatchObject({ code: "not_found" });
      }
      const counted = await t.kernel.records.count(t.north, "parcels");
      expect(counted.count).toBe(rows.length);
    });

    test("covers adding and editing", async () => {
      const make = t.create(t.north, "parcels", { label: "Elsewhere", region: "North" });
      await expect(make).rejects.toMatchObject({ code: "forbidden" });
      const id = await t.create(t.north, "parcels", { label: `S${++n}` });
      expect((await t.values(id)).region).toBe("north");
      const move = t.run(t.north, id, "edit", { region: "NORTH" });
      await expect(move).rejects.toMatchObject({ code: "forbidden" });
      expect((await t.values(id)).region).toBe("north");
    });

    test("holds for keys that the database would treat as equal", async () => {
      await add(target.db, "depots", [{ code: "Key", name: "Key", region: "north" }]);
      for (const key of ["key", "KEY", "Key ", "Kéy"]) {
        const open = t.kernel.records.get(t.manager, "depots", key);
        await expect(open).rejects.toMatchObject({ code: "not_found" });
      }
      const id = await parcel();
      for (const key of [`${id}abc`, `${id}.0`, "0 OR 1=1", "99999999999999999999999"]) {
        const open = t.kernel.records.get(t.manager, "parcels", key);
        await expect(open).rejects.toMatchObject({ code: expect.stringMatching(/invalid|not_f/) });
      }
    });
  });

  describe("a masked column", () => {
    const secret = "pin 48151623 from the customer";
    const hide = async () => {
      const id = await parcel();
      await t.kernel.actions.run(t.manager, "parcels", id, "set_pin", {
        reason: secret,
        version: (await t.kernel.records.get(t.manager, "parcels", id)).version,
      });
      return id;
    };

    test("is never shown, filtered, sorted, grouped or told apart by its version", async () => {
      const [a, b] = [await hide(), await hide()];
      const row = await t.kernel.records.get(t.north, "parcels", a);
      expect(JSON.stringify(row)).not.toContain("48151623");
      for (const q of [{ filters: { pin: secret } }, { sort: "pin" }]) {
        await expect(t.labels(q)).rejects.toMatchObject({ code: "invalid" });
      }
      const grouped = t.kernel.records.aggregate(t.manager, "parcels", {
        ...{ measure: "count", groupBy: "pin" },
      });
      await expect(grouped).rejects.toMatchObject({ code: "invalid" });
      const other = await t.kernel.records.get(t.north, "parcels", b);
      expect(row.version).toMatch(/^[0-9a-f]{64}$/);
      expect(other.version).not.toBe(row.version);
      const [raw] = await target.db.read((tx) =>
        tx.query(`SELECT pin FROM parcels WHERE id = ${tx.dialect.placeholder(1)}`, [a]),
      );
      expect(raw?.pin).toBe(secret);
    });

    test("changes the version, so a change to it isn't overwritten unseen", async () => {
      const id = await parcel();
      const before = await t.kernel.records.get(t.north, "parcels", id);
      await t.run(t.manager, id, "set_pin");
      const edit = t.run(t.north, id, "edit", { note: "late" }, before.version);
      await expect(edit).rejects.toMatchObject({ code: "conflict" });
    });
  });

  describe("a version", () => {
    test("changes with every column, and only with a change", async () => {
      const id = await parcel({ note: "a", details: { a: 1 }, price: "1.10", weight: "0.1" });
      const version = async () => (await t.kernel.records.get(t.manager, "parcels", id)).version;
      const seen = new Set([await version()]);
      expect(await version()).toBe([...seen][0] as string);
      for (const input of [
        ...[{ note: "b" }, { note: null }, { note: "" }, { note: "b " }, { note: "B " }],
        ...[{ price: "1.11" }, { weight: "0.10000000000000002" }, { fragile: true }],
        ...[{ serial: "9007199254740993" }, { serial: "9007199254740992" }],
        ...[{ details: { a: "1" } }, { details: null }, { due: "2026-01-01" }],
        ...[{ seen_at: "2026-01-01T00:00:00.001Z" }, { seen_at: "2026-01-01T00:00:00.002Z" }],
        ...[{ status: "sent" }, { region: "south" }, { pieces: "2" }],
      ]) {
        await t.run(t.manager, id, "edit", input);
        const now = await version();
        expect(seen.has(now)).toBe(false);
        seen.add(now);
      }
    });
  });

  describe("a change", () => {
    test("of many at once from two servers, exactly one wins", async () => {
      const id = await parcel();
      const { version } = await t.kernel.records.get(t.manager, "parcels", id);
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) => {
          const from = i % 2 ? t : second;
          return from.run(from.manager, id, "edit", { note: `try ${i}` }, version);
        }),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const r of results) {
        if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "conflict" });
      }
    });

    test("never loses another one", async () => {
      const id = await parcel();
      let done = 0;
      const one = async (from: TestApp) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          try {
            await from.run(from.manager, id, "add_piece");
            done++;
            return;
          } catch (e) {
            expect(e).toMatchObject({ code: "conflict" });
          }
        }
      };
      await Promise.all([t, second, t, second, t, second].map(one));
      expect(done).toBe(6);
      expect((await t.values(id)).pieces).toBe(7);
    });

    test("waits for the row, then sees what was saved", async () => {
      if (target.other === target.db) return;
      const id = await parcel({ note: "first" });
      const before = await t.kernel.records.get(t.manager, "parcels", id);
      const slow = target.other.write(async (tx) => {
        await tx.query(`UPDATE parcels SET note = 'from elsewhere' WHERE label = 'S${n}'`);
        await Bun.sleep(300);
      });
      await Bun.sleep(100);
      const edit = t.run(t.manager, id, "edit", { note: "mine" }, before.version);
      await expect(edit).rejects.toMatchObject({ code: "conflict" });
      await slow;
      expect(await note(id)).toBe("from elsewhere");
    });

    test("sees what was saved since it started, once it holds the row", async () => {
      // With SQLite nobody else can save anything in the meantime.
      if (target.other === target.db || target.tables === "sqlite") return;
      const id = await parcel({ note: "first" });
      const read = `SELECT note FROM parcels WHERE id = ${Number(id)}`;
      await target.db.write(async (tx) => {
        expect(await tx.query(read)).toEqual([{ note: "first" }]);
        await target.other.write((o) =>
          o.query(`UPDATE parcels SET note = 'second' WHERE id = ${Number(id)}`),
        );
        await tx.query(`${read} FOR UPDATE`);
        expect(await tx.query(read)).toEqual([{ note: "second" }]);
      });
    });

    test("is undone as a whole if any part fails", async () => {
      const id = await parcel({ note: "before" });
      await expect(t.run(t.manager, id, "swallow")).rejects.toThrow();
      expect(await note(id)).toBe("before");
      const move = target.db.write(async (tx) => {
        await tx.query("UPDATE parcels SET note = 'gone'");
        throw new Error("stop");
      });
      await expect(move).rejects.toThrow("stop");
      expect(await note(id)).toBe("before");
    });

    test("isn't reported as saved when it was undone", async () => {
      const id = await parcel({ note: "before" });
      const swallowed = target.db.write(async (tx) => {
        await tx.query("UPDATE parcels SET note = 'after'");
        await tx.query("INSERT INTO no_such_table (a) VALUES (1)").catch(() => {});
      });
      await expect(swallowed).rejects.toThrow();
      expect(await note(id)).toBe("before");
    });

    test("that fails never puts a value in the error", async () => {
      const secret = "hunter2-hunter2";
      await add(target.db, "depots", [{ code: secret, name: "x", region: "x" }]);
      for (const row of [
        { code: secret, name: "y", region: "y" },
        { code: "z", nope: secret },
      ]) {
        const e = (await add(target.db, "depots", [row]).catch((e) => e)) as Error;
        expect(Bun.inspect(e)).not.toContain(secret);
      }
    });
  });

  test("the app doesn't start with a table or column that isn't there", async () => {
    const start = (change: object) =>
      app(target.db, (def) => ({ ...def, resources: { parcels: { ...parcels, ...change } } }));
    await expect(start({ table: "nowhere", links: {} })).rejects.toThrow("does not exist");
    await expect(start({ search: ["nope"], links: {} })).rejects.toThrow("does not exist");
  });

  test("the audit log shows what changed", async () => {
    const id = await parcel({ note: "old" });
    await t.run(t.manager, id, "edit", { note: "new", price: "2.50" });
    const [entry] = await t.kernel.records.history(t.manager, "parcels", id);
    expect(entry).toMatchObject({
      ...{ kind: "succeeded", reason: REASON, record: id },
      changes: { note: { from: "old", to: "new" }, price: { from: null, to: "2.50" } },
    });
  });
});
