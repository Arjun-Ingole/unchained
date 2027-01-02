/*
 * Makes a snapshot of the store as an older version leaves it, by running that version:
 *
 *   bun packages/unchained/test/upgrades/make.ts <commit> <name>
 *
 * Keep the ones there are: each stands for databases that exist. Add one when a release comes out.
 */
import { mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import type { pglite } from "../../src/db/pglite.ts";
import type { Db, Tx } from "../../src/db/types.ts";
import type { Kernel } from "../../src/index.ts";
import { type Facts, PEOPLE, REASON, SECRET, seedVendors, snapshotApp } from "./app.ts";

const [commit = "", name = ""] = process.argv.slice(2);
if (!commit || !name) throw new Error("Usage: make.ts <commit> <name>");
const root = join(import.meta.dir, "../../../..");
const old = await mkdtemp(join(tmpdir(), "unchained-"));
await $`git -C ${root} archive ${commit} packages/unchained | tar -x -C ${old}`;
for (const at of ["node_modules", "packages/unchained/node_modules"]) {
  await symlink(join(root, at), join(old, at));
}
const load = (path: string) => import(join(old, "packages/unchained/src", path));

const { Kernel: Old } = (await load("core/kernel.ts")) as { Kernel: typeof Kernel };
const { pglite: oldPglite } = (await load("db/pglite.ts")) as { pglite: typeof pglite };
const { totpCode, stepAt } = await load("store/totp.ts");

/** The statements that made the tables, in the order the old version ran them. */
const schema: string[] = [];
const store = oldPglite();
const recorded: Db = {
  ...store,
  write: (fn) =>
    store.write((tx) =>
      fn({
        ...tx,
        query: (text, params) => {
          if (/^\s*(CREATE|ALTER|DROP)\b/.test(text)) schema.push(text);
          return tx.query(text, params);
        },
      } as Tx),
    ),
};
const main = oldPglite();
await seedVendors(main);

const YEARS = 60 * 365;
const calls = await Bun.file(join(old, "packages/unchained/src/core/service-calls.ts")).exists();
const kernel = await Old.create(snapshotApp(main, calls), { system: recorded, secret: SECRET });
for (const p of PEOPLE) await kernel.store.people.upsert(p);
const person = async (email: string) => {
  const found = await kernel.store.people.byEmail(email);
  if (!found) throw new Error(`no ${email}`);
  return found;
};
const [cleo, liv, ada] = await Promise.all(PEOPLE.map((p) => person(p.email)));
if (!cleo || !liv || !ada) throw new Error("nobody there");

const totp = await kernel.store.transaction((tx) => kernel.store.mfa.prepare(tx, cleo));
const { codes } = await kernel.store.mfa.confirm(
  cleo,
  totpCode(totp, stepAt(Date.now())),
  async () => {},
);
const session = await kernel.store.sessions.create(cleo.id, {
  ...{ hours: YEARS * 24, idleMinutes: YEARS * 24 * 60, device: "Firefox on Linux" },
});
const { token: agent } = await kernel.createAgent(cleo, {
  ...{ name: "Helper", resources: ["vendors"], canPropose: true, days: YEARS },
});
const acting = await kernel.store.agents.byToken(agent);
if (!acting) throw new Error("no agent");

const version = async (id: string) => (await kernel.records.get(liv, "vendors", id)).version;
const edit = async (who: typeof cleo | typeof acting, id: string, city: string) => {
  const body = { input: { city }, reason: REASON, version: await version(id) };
  const done = await kernel.actions.run(who, "vendors", id, "edit", body);
  return done.status === "pending" ? done.proposal : "";
};
const create = async (input: object) => {
  const done = await kernel.actions.create(cleo, "vendors", { input, reason: REASON });
  return done.status === "pending" ? done.proposal : "";
};
await edit(cleo, "1", "Bergen");
const rejected = await create({ name: "Elm", city: "Gent" });
await kernel.approvals.decide(liv, rejected, false, "We have this one already");
const requests: Facts["requests"] = {
  rejected,
  edit: await edit(acting, "2", "Milan"),
  create: await create({ name: "Fir", city: "Lund", iban: "SE06" }),
};
await kernel.roleRequests.create(cleo, { role: "lead", reason: REASON, hours: 8 });

if (calls) {
  const file = { mode: "create" as const, columns: ["name", "city"], key: null };
  const rows = [{ row: 2, values: ["Gum", "Nice"], version: null }];
  // biome-ignore lint/suspicious/noExplicitAny: its type is that of another version
  const given = { file: { ...file, rows } as any, reason: REASON, source: "vendors.csv" };
  const asked = await kernel.imports.run(cleo, "vendors", given);
  if (asked.status !== "pending") throw new Error(`the import: ${JSON.stringify(asked)}`);
  requests.file = asked.proposal;
  const paying = { input: { note: "March" }, reason: REASON, version: await version("3") };
  await kernel.actions.run(cleo, "vendors", "3", "pay", paying).catch(() => {});
  await kernel.views.create(cleo, "vendors", {
    ...{ name: "In Porto", shared: true, query: "f.city=Porto", columns: null },
  });
}
const checkpoint = await kernel.store.audit.checkpoint();
const { ok, entries } = await kernel.store.audit.verify(checkpoint);
if (!ok || !checkpoint) throw new Error("its own audit log is broken");

/** Every row, leaving out the columns that Postgres fills in itself. */
async function rowsOf(table: string): Promise<string[]> {
  return store.read(async (tx) => {
    const columns = await tx.query<{ name: string }>(
      `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'unchained'
         AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`,
      [table],
    );
    const names = columns.map((c) => `"${c.name}"`);
    const values = names.map((n) => `quote_nullable(${n}::text)`).join(" || ', ' || ");
    const rows = await tx.query<{ v: string }>(
      `SELECT ${values} AS v FROM unchained.${table} ORDER BY 1`,
    );
    const into = `INSERT INTO unchained.${table} (${names.join(", ")}) OVERRIDING SYSTEM VALUE`;
    const inserts = rows.map((r) => `${into} VALUES (${r.v});`);
    const [counter] = await tx.query<{ column: string }>(
      `SELECT column_name AS column FROM information_schema.columns WHERE table_schema = 'unchained'
         AND table_name = $1 AND is_identity = 'YES'`,
      [table],
    );
    if (!counter || !rows.length) return inserts;
    const sequence = `pg_get_serial_sequence('unchained.${table}', '${counter.column}')`;
    return [
      ...inserts,
      `SELECT setval(${sequence}, max(${counter.column})) FROM unchained.${table};`,
    ];
  });
}
const tables = [...schema.join("\n").matchAll(/CREATE TABLE(?: IF NOT EXISTS)? unchained\.(\w+)/g)];
const data: string[] = [];
for (const [, table = ""] of tables) data.push(...(await rowsOf(table)));

const [hash] = (await $`git -C ${root} rev-parse --short ${commit}`.text()).split("\n");
const facts: Facts = {
  ...{ commit: hash ?? "", totp, recovery: codes[0] ?? "", session, agent, entries },
  ...{ checkpoint, requests },
};
const to = join(import.meta.dir, "snapshots", name);
const text = [...schema.map((s) => `${s};`), "-- what was in it", ...data].join("\n");
await Bun.write(`${to}.sql`, `${text}\n`);
await Bun.write(`${to}.json`, `${JSON.stringify(facts, null, 2)}\n`);
await $`rm -rf ${old}`;
console.log(`${to}.sql: ${entries} audit entries`);
process.exit(0);
