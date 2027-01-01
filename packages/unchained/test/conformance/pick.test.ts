import { afterAll, beforeAll, expect, test } from "bun:test";
import { z } from "zod";
import { action, type Human } from "../../src/index.ts";
import { app, depots, parcels, REASON, type TestApp } from "./app.ts";
import { everyDatabase } from "./databases.ts";

const combine = action({
  ...{ label: "Combine", description: "Notes another parcel.", access: ["north", "manager"] },
  input: z.object({ other: z.union([z.string(), z.number()]).describe("Other parcel") }),
  links: { other: "parcels" },
  run: ({ input, update }) => update({ note: `with ${input.other}` }),
});

everyDatabase((target) => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    t = await app(target.db, (def) => ({
      ...def,
      resources: { parcels: { ...parcels, actions: { combine } }, depots },
    }));
    for (const [label, region] of Object.entries({ A: "north", B: "north", C: "south" })) {
      ids[label] = await t.create(t.manager, "parcels", { label, region });
    }
  }, 60_000);
  afterAll(() => t?.system.close());
  const pick = async (who: Human, other: unknown) => {
    const { version } = await t.kernel.records.get(who, "parcels", ids.A as string);
    const body = { input: { other }, version, reason: REASON };
    return t.kernel.actions.run(who, "parcels", ids.A as string, "combine", body);
  };

  test("an action only takes records the person may see", async () => {
    await pick(t.north, ids.B);
    expect((await t.values(ids.A as string)).note).toBe(`with ${ids.B}`);
    await pick(t.north, Number(ids.B));
    await pick(t.manager, ids.C);
    const refused = { code: "invalid", message: expect.stringContaining("Other parcel: not f") };
    await expect(pick(t.north, ids.C)).rejects.toMatchObject(refused);
    await expect(pick(t.north, "999999")).rejects.toMatchObject(refused);
    // Another spelling of a key that exists is no key.
    await expect(pick(t.north, `0${ids.B}`)).rejects.toMatchObject(refused);
    for (const bad of [`${ids.B}abc`, "1 OR 1=1", ""]) {
      await expect(pick(t.north, bad)).rejects.toMatchObject({ code: "invalid" });
    }
    expect((await t.values(ids.A as string)).note).toBe(`with ${ids.C}`);
  });
});
