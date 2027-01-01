import { afterAll, afterEach, beforeEach } from "bun:test";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { type Extensions, PGlite } from "@electric-sql/pglite";

/**
 * Creating a database from nothing takes almost a second and 1 GB of memory, copying an empty one
 * a tenth of that. Every test file starts with fresh modules, so the empty one is kept on disk.
 */
const library = Bun.resolveSync("@electric-sql/pglite/package.json", import.meta.dir);
const { version } = await Bun.file(library).json();
const blank = join(import.meta.dir, `../../../node_modules/.cache/empty-database-${version}.tar`);

async function createBlank() {
  const pg = await PGlite.create();
  const copy = await pg.dumpDataDir("none");
  await pg.close();
  // Files run in parallel: renaming means none of them can read half a copy.
  const partial = `${blank}.${crypto.randomUUID()}`;
  await Bun.write(partial, copy);
  await rename(partial, blank);
}

/** Databases to close when the running test ends, or when the file does if opened in beforeAll. */
const shared: PGlite[] = [];
let opened = shared;

/** An empty database for a test that closes it itself, such as after the server in front of it. */
export async function copyEmpty(extensions: Extensions = {}): Promise<PGlite> {
  if (!(await Bun.file(blank).exists())) await createBlank();
  return PGlite.create({ loadDataDir: Bun.file(blank), extensions });
}

/** An empty database that closes by itself: an open one holds over 100 MB. */
export async function emptyDatabase(extensions?: Extensions): Promise<PGlite> {
  const owner = opened;
  const pg = await copyEmpty(extensions);
  owner.push(pg);
  return pg;
}

const close = (list: PGlite[]) => Promise.all(list.splice(0).map((pg) => pg.closed || pg.close()));
beforeEach(() => {
  opened = [];
});
afterEach(async () => {
  const done = opened;
  opened = shared;
  await close(done);
});
afterAll(() => close(shared));
