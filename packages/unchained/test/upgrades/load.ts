import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import type { KernelOptions } from "../../src/core/kernel.ts";
import { pglite } from "../../src/db/pglite.ts";
import type { Db } from "../../src/db/types.ts";
import type { Human } from "../../src/index.ts";
import { Kernel } from "../../src/index.ts";
import { emptyDatabase } from "../empty-database.ts";
import { type Facts, PEOPLE, SECRET, seedVendors, snapshotApp } from "./app.ts";

export const SNAPSHOTS = ["first-commit", "before-migrations", "first-migration"] as const;
export type Snapshot = (typeof SNAPSHOTS)[number];

/** A system database as an older version left it, before this one has seen it. */
export async function older(name: Snapshot): Promise<{ pg: PGlite; db: Db; facts: Facts }> {
  const file = (ending: string) => Bun.file(join(import.meta.dir, `snapshots/${name}.${ending}`));
  const pg = await emptyDatabase();
  await pg.exec(await file("sql").text());
  // The other service forgets a call after a day, and a snapshot gets older than that.
  if (name !== "first-commit") await pg.exec("UPDATE unchained.calls SET sent_at = now()");
  return { pg, db: pglite(pg), facts: await file("json").json() };
}

/** This version, started on an older store. */
export async function upgraded(name: Snapshot, options: Partial<KernelOptions> = {}) {
  const { pg, db: system, facts } = await older(name);
  const main = pglite(await emptyDatabase());
  await seedVendors(main);
  // The one change that was carried out before the snapshot was taken.
  await main.write((tx) => tx.query("UPDATE vendors SET city = 'Bergen' WHERE id = 1"));
  const start = (o: Partial<KernelOptions> = {}) =>
    Kernel.create(snapshotApp(main), { system, secret: SECRET, ...o });
  const kernel = await start(options);
  const [cleo, liv, ada] = (await Promise.all(
    PEOPLE.map((p) => kernel.store.people.byEmail(p.email)),
  )) as [Human, Human, Human];
  const vendor = async (id: string) => (await kernel.records.get(liv, "vendors", id)).values;
  return { kernel, start, system, pg, main, facts, cleo, liv, ada, vendor };
}
