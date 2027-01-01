import { basename, relative, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { readSchema, type TableInfo } from "../db/inspect.ts";
import { pglite } from "../db/pglite.ts";
import { type Address, parseAddress } from "./address.ts";
import { chooseTables } from "./choose.ts";
import { inspect } from "./connect.ts";
import { describe, type Target } from "./describe.ts";
import { NAME } from "./framework.ts";
import { type Names, nameTable } from "./names.ts";
import { type Files, projectFiles } from "./project-files.ts";
import { ask, confirm } from "./prompt.ts";
import { READERS, resourceFile } from "./resource-file.ts";
import { freePort, install, run } from "./start.ts";
import { fill } from "./templates/sample.ts";
import { dim, green, Problem, say, yellow } from "./terminal.ts";
import { checkEmpty, writeFiles } from "./write-files.ts";

export interface NewOptions {
  folder?: string | undefined;
  /** An address given without being typed into the command itself. */
  url?: string | undefined;
  sample: boolean;
  tables: string[];
  schema?: string | undefined;
  write: boolean;
  quiet: boolean;
  install: boolean;
  start: boolean;
}

/** Creates a project and, unless told otherwise, installs and starts it. */
export async function newProject(o: NewOptions): Promise<number> {
  const began = performance.now();
  const typed =
    o.folder ?? (o.quiet ? "internal-tools" : await ask("Folder", { fallback: "internal-tools" }));
  const folder = resolve(typed);
  checkEmpty(folder);

  const address = o.sample ? null : await findAddress(o);
  const found = address ? await readDatabase(address, o) : await readSample();
  const write = o.write || !address || (!o.quiet && (await askWrite()));
  const port = await freePort();
  const files = project(found, {
    folder: basename(folder),
    port,
    write,
    url: address?.url ?? null,
  });
  await writeFiles(folder, files);
  const shown = relative(process.cwd(), folder) || ".";
  say`${green("✓")} Wrote ${Object.keys(files).length} files to ${shown}`;
  hint(files);

  if (!o.install) {
    say`  Next: cd ${shown} && bun install && bun dev`;
    return 0;
  }
  say`  ${dim("Installing packages…")}`;
  await install(folder);
  if (o.start) return run(folder, port, began);
  say`  Next: cd ${shown} && bun dev`;
  return 0;
}

async function findAddress(o: NewOptions): Promise<Address | null> {
  if (o.url) {
    const address = parseAddress(o.url);
    say`  Database: ${address.shown}`;
    return address;
  }
  if (o.quiet) {
    throw new Problem("Which database?", [
      "Set DATABASE_URL, pipe the address in with --url-stdin, or use --sample to try it with made-up data.",
    ]);
  }
  for (;;) {
    const typed = await ask("Database address", { secret: true, hint: "Enter for made-up data" });
    if (!typed) return null;
    try {
      return parseAddress(typed);
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      say`${yellow("!")} ${e.message}`;
      for (const h of e.help) say`  ${dim(h)}`;
    }
  }
}

const askWrite = () =>
  confirm("Let some people add and change records? You can do this later", false);

async function readDatabase(address: Address, o: NewOptions): Promise<TableInfo[]> {
  const { tables, level } = await inspect(address);
  if (address.live) say`${yellow("!")} ${address.live} This command only reads.`;
  if (level === "everything") {
    say`${yellow("!")} This database user can do anything. Give the app a user of its own.`;
  } else if (level === "write" && !o.write) {
    say`${yellow("!")} This database user can change data. One that can only read is enough.`;
  }
  return chooseTables(tables, o);
}

/** Builds the made-up database in memory and treats it like any other. */
async function readSample(): Promise<TableInfo[]> {
  const db = pglite(new PGlite());
  try {
    await fill(db);
    return await chooseTables(await readSchema(db), { tables: [], quiet: true });
  } finally {
    await db.close();
  }
}

/** All files of a project for these tables. */
export function project(
  tables: TableInfo[],
  p: { folder: string; port: number; write: boolean; url: string | null },
): Files {
  const used = new Set<string>();
  const named = tables.map((table) => ({ table, names: nameTable(table, used) }));
  const targets: Target[] = named.map((n) => ({ key: n.names.key, table: n.table }));
  const readers = p.write ? ["staff", "editor", "admin"] : READERS;
  const resources = named.map(({ table, names }): [string, { content: string }] => {
    const draft = describe(table, names, targets, p.write);
    return [`resources/${names.file}`, { content: resourceFile(draft, NAME, readers) }];
  });
  const names: Names[] = named.map((n) => n.names);
  return {
    ...projectFiles({ ...p, resources: names }),
    ...Object.fromEntries(resources),
    ...(p.url ? {} : { "sample.ts": { content: sample } }),
  };
}

function hint(files: Files): void {
  const marked = Object.values(files).filter((f) =>
    /looks? like (a )?(secret|personal)/i.test(f.content),
  );
  if (marked.length > 0) {
    say`  ${dim("Columns that look like secrets were left out, personal data is for admins only. Check resources/.")}`;
  }
}

const source = await Bun.file(new URL("./templates/sample.ts", import.meta.url)).text();
const sample = source.replace('from "../../index.ts"', `from ${JSON.stringify(NAME)}`);
