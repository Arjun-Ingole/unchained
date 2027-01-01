import { afterEach, beforeEach } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { opsApp, people } from "../../../examples/ops/app.ts";
import { seed } from "../../../examples/ops/seed.ts";
import type { AppDef, Human } from "../src/core/define.ts";
import { pglite } from "../src/db/pglite.ts";
import { type Anchor, type Db, Kernel } from "../src/index.ts";

export const SECRET = "test-secret-test-secret-test-secret";
export const ORIGIN = "http://localhost:3000";

/** Creating a database takes most of a test's time. Copying an empty one is ten times faster. */
let blank: Promise<File | Blob> | undefined;
async function emptyDatabase(): Promise<PGlite> {
  blank ??= PGlite.create().then(async (pg) => {
    const copy = await pg.dumpDataDir("none");
    await pg.close();
    return copy;
  });
  const pg = await PGlite.create({ loadDataDir: await blank });
  opened?.push(pg);
  return pg;
}

/**
 * Databases opened by the running test, closed when it ends: each holds a lot of memory. Those a
 * whole file shares are opened in beforeAll, while this is null, and end with the process.
 */
let opened: PGlite[] | null = null;
beforeEach(() => {
  opened = [];
});
afterEach(async () => {
  const done = opened ?? [];
  opened = null;
  await Promise.all(done.map((pg) => pg.close()));
});

export async function setup(
  change: (def: AppDef) => AppDef = (d) => d,
  companyDb?: Db,
  options: { anchor?: Anchor; system?: Db } = {},
) {
  const systemPg = await emptyDatabase();
  const system = options.system ?? pglite(systemPg);
  const company = companyDb ?? pglite(await emptyDatabase());
  await seed(company);
  const kernel = await Kernel.create(change(opsApp(company)), {
    ...options,
    system,
    secret: SECRET,
  });
  for (const p of people) await kernel.store.people.upsert(p);
  const user = async (name: string) =>
    (await kernel.store.people.byEmail(`${name}@acme.test`)) as Human;
  const [sam, priya, lena] = await Promise.all([user("sam"), user("priya"), user("lena")]);
  /** Makes an agent for someone and returns it with its token. */
  const agent = async (owner: Human, resources = ["invoices", "vendors"], canPropose = true) => {
    const { token, id } = await kernel.createAgent(owner, {
      name: "Test agent",
      resources,
      canPropose,
      days: 1,
    });
    const actor = await kernel.store.agents.byToken(token);
    if (!actor) throw new Error("agent not found");
    return { token, id, actor };
  };
  const audit = () => kernel.store.audit.list({ limit: 200 });
  const count = async (table: string) => {
    const [r] = await company.read((tx) =>
      tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`),
    );
    return r?.n;
  };
  return { kernel, company, system, systemPg, sam, priya, lena, agent, audit, count };
}
