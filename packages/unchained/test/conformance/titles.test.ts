import { beforeAll, describe, expect, test } from "bun:test";
import { manifest } from "../../src/core/manifest.ts";
import type { ResourceDef } from "../../src/index.ts";
import { app, depots, parcels, type TestApp } from "./app.ts";
import { add, everyDatabase } from "./databases.ts";

everyDatabase((target) => {
  const titled = (title: ResourceDef["title"], more: Partial<ResourceDef> = {}) =>
    app(target.db, (def) => ({
      ...def,
      resources: {
        depots,
        parcels: { ...parcels, title, ...more },
        // Points to parcels, so the title of a title is needed too.
        copies: {
          ...{ label: "Copies", table: "parcels", title: ["serial", "status"], read: parcels.read },
          ...{ links: { serial: "parcels" }, search: ["label"] },
          columns: ["serial", "status", "label"],
        },
      },
    }));
  let t: TestApp;
  const ids: Record<string, string> = {};
  const start = async (...of: Parameters<typeof titled>) => {
    t = await titled(...of);
  };
  beforeAll(async () => {
    await add(target.db, "depots", [
      { code: "A", name: "Alpha", region: "north" },
      { code: "B", name: "Beta", region: "south" },
    ]);
    await add(target.db, "parcels", [
      { label: "P1", depot: "A", pieces: 2, status: "on_hold", region: "north", pin: "4815" },
      { label: "P2", depot: "B", pieces: 3, status: "sent", region: "north" },
      { label: "P3", depot: null, pieces: 4, status: "sent", region: "south" },
    ]);
    const key = "SELECT id, label FROM parcels ORDER BY id";
    for (const row of await target.db.read((tx) => tx.query(key))) {
      ids[String(row.label)] = String(row.id);
    }
  }, 60_000);
  const titles = async (who = t.manager) =>
    (await t.kernel.records.list(who, "parcels", { sort: "label" })).rows.map((r) => r.title);

  describe("made from several columns", () => {
    beforeAll(() => start(["depot", "status"]));

    test("use the title of a linked record, as far as the person may see it", async () => {
      // SQLite has no type for choices, so there a status is any text.
      const held = target.tables === "sqlite" ? "on_hold" : "On hold";
      const sent = target.tables === "sqlite" ? "sent" : "Sent";
      expect(await titles()).toEqual([`Alpha · ${held}`, `Beta · ${sent}`, sent]);
      expect(await titles(t.north)).toEqual([`Alpha · ${held}`, sent]);
      const one = await t.kernel.records.get(t.north, "parcels", ids.P2 as string);
      expect(one.title).toBe(sent);
    });

    test("are found by searching, and can be picked", async () => {
      const { found } = await t.kernel.search.all(t.north, "P2");
      expect(found.find((x) => x.resource === "parcels")).toMatchObject({
        ...{ id: ids.P2, title: expect.not.stringContaining("Beta") },
      });
      const choices = await t.kernel.records.choices(t.manager, "parcels", "P1");
      expect(choices).toMatchObject([
        { id: ids.P1, title: expect.stringMatching(/^Alpha · on.hold$/i) },
      ]);
      expect(await t.kernel.records.choices(t.north, "parcels", "P3")).toEqual([]);
    });

    test("aren't one column for the list", () => {
      const r = manifest(t.kernel, t.manager).find((x) => x.name === "parcels");
      expect(r).toMatchObject({ title: null, titleFrom: ["depot", "status"] });
    });
  });

  describe("made by a function", () => {
    const seen: string[][] = [];
    beforeAll(() =>
      start((parcel, links) => {
        seen.push(Object.keys(parcel));
        if (parcel.label === "P3") throw new Error("can't name P3");
        return `${parcel.pieces} at ${links.depot}`;
      }),
    );

    test("get the record without what is sensitive, and the key of a hidden link", async () => {
      expect(await titles()).toEqual(["2 at Alpha", "3 at Beta", ids.P3 as string]);
      expect(await titles(t.north)).toEqual(["2 at Alpha", "3 at #B"]);
      expect(seen[0]).toContain("label");
      expect(seen.flat()).not.toContain("pin");
    });
  });

  describe("of records that point to each other", () => {
    test("come to an end", async () => {
      // Serials aren't keys of parcels here. What matters is that nothing waits forever.
      await start(["label", "serial"], { links: { serial: "copies" } });
      expect((await titles()).every((title) => /^P\d/.test(title))).toBe(true);
    });
  });
});
