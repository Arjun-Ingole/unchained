import { afterAll, beforeAll, expect, test } from "bun:test";
import { z } from "zod";
import { action, now } from "../../src/index.ts";
import { app, depots, parcels, type TestApp } from "./app.ts";
import { everyDatabase } from "./databases.ts";

const receive = action({
  ...{ label: "Receive", description: "Books a parcel in.", access: ["manager"] },
  masked: ["pin"],
  input: z.object({ label: z.string(), pin: z.string().optional(), stop: z.boolean().optional() }),
  run: async ({ record, input, insert }) => {
    const { stop, ...values } = input;
    const id = await insert("parcels", { ...values, depot: record.code, pieces: 2 });
    if (stop) throw new Error(`stopped after ${id}`);
    return { message: `It is number ${id}` };
  },
});

everyDatabase((target) => {
  let t: TestApp;
  beforeAll(async () => {
    t = await app(target.db, (def) => ({
      ...def,
      resources: {
        parcels: { ...parcels, defaults: { price: "1.50", seen_at: now } },
        depots: { ...depots, actions: { receive } },
      },
    }));
    await t.create(t.manager, "depots", { code: "D", name: "Dock", region: "south" });
  }, 60_000);
  afterAll(() => t?.system.close());
  const start = async (input: object) =>
    t.kernel.actions.run(t.manager, "depots", "D", "receive", {
      ...{ input, reason: "It arrived this morning" },
      version: (await t.kernel.records.get(t.manager, "depots", "D")).version,
    });

  test("an action adds a record elsewhere, and both histories show it", async () => {
    const done = await start({ label: "Box", pin: "secret pin" });
    const id = /\d+/.exec(JSON.stringify(done))?.[0] as string;
    // The defaults of its resource apply, as for any new record.
    expect(await t.values(id)).toMatchObject({ label: "Box", depot: "D", pieces: 2 });
    expect(Number((await t.values(id)).price)).toBe(1.5);
    expect((await t.values(id)).seen_at).not.toBeNull();

    const [entry, started] = await t.kernel.records.history(t.manager, "depots", "D");
    expect(entry).toMatchObject({
      ...{ kind: "succeeded", action: "receive", changes: {} },
      added: [{ resource: "parcels", record: id }],
    });
    expect(started?.input).toEqual({ label: "Box", pin: "••••••" });
    const [made] = (await t.kernel.records.history(t.manager, "parcels", id)).filter(
      (e) => e.kind === "succeeded",
    );
    expect(made).toMatchObject({
      ...{ action: "create", detail: "Added by “Receive”", operation: entry?.operation },
      changes: { label: { from: null, to: "Box" }, pieces: { from: null, to: 2 } },
    });
    expect(JSON.stringify(made)).not.toContain("secret pin");
  });

  test("nothing is added when the action fails", async () => {
    await expect(start({ label: "Lost", stop: true })).rejects.toThrow("stopped after");
    expect(await t.labels({ search: "Lost" })).toEqual([]);
  });
});
