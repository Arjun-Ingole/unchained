import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TableInfo } from "../db/inspect.ts";
import { parseAddress } from "./address.ts";
import { chooseTables } from "./choose.ts";
import { inspect } from "./connect.ts";
import { describe, type Target } from "./describe.ts";
import { NAME } from "./framework.ts";
import { nameTable } from "./names.ts";
import { importLine, resourceEntry } from "./project-files.ts";
import { READERS, resourceFile } from "./resource-file.ts";
import { tableName } from "./tables.ts";
import { bold, dim, green, Problem, say } from "./terminal.ts";
import { writeFiles } from "./write-files.ts";

export interface AddOptions {
  folder: string;
  url?: string | undefined;
  tables: string[];
  schema?: string | undefined;
  write: boolean;
  quiet: boolean;
}

/** What the project already has, read from its files without running them. */
function existing(folder: string) {
  const resources = join(folder, "resources");
  const app = join(folder, "app.ts");
  if (!existsSync(app) || !existsSync(resources)) {
    throw new Problem("This folder isn't a project made by this command.", [
      "Run it in the folder that has app.ts and resources/ in it.",
    ]);
  }
  const files = readdirSync(resources).filter(
    (f) => /\.tsx?$/.test(f) && existsSync(join(resources, f)),
  );
  const code = files.map((f) => readFileSync(join(resources, f), "utf8"));
  const tables = files.flatMap((file, i) => {
    const literal = /^\s*table:\s*("(?:[^"\\]|\\.)*")/m.exec(code[i] ?? "")?.[1];
    const key = file
      .replace(/\.tsx?$/, "")
      .replaceAll("-", "_")
      .replace(/_table$/, "");
    return literal ? [{ key, table: JSON.parse(literal) as string }] : [];
  });
  return {
    app: readFileSync(app, "utf8"),
    tables,
    editors: code.some((c) => c.includes('"editor"')),
  };
}

/** Writes definitions for more tables. Files that exist are never changed. */
export async function addTables(o: AddOptions): Promise<number> {
  const has = existing(o.folder);
  if (!o.url) throw new Problem("There is no DATABASE_URL in this project's .env.");
  const address = parseAddress(o.url);
  say`  ${dim(`Reading ${address.shown}`)}`;
  const source = await inspect(address);
  const all = source.tables;
  const isNew = (t: TableInfo) => !has.tables.some((x) => x.table === tableName(t));
  for (const name of o.tables) {
    if (has.tables.some((x) => x.table === name))
      throw new Problem(`${name} is already in this project.`);
  }
  const others = all.filter(isNew);
  if (!others.length) throw new Problem("Every table is already in this project.");
  const chosen = await chooseTables(others, o);

  const used = new Set(has.tables.map((t) => t.key));
  const named = chosen.map((table) => ({ table, names: nameTable(table, used) }));
  const old = has.tables.flatMap(({ key, table }): Target[] => {
    const info = all.find((t) => tableName(t) === table);
    // Someone may have given it another name in app.ts. Then a link would stop the app.
    return info && new RegExp(`\\b${key}\\b`).test(has.app) ? [{ key, table: info }] : [];
  });
  const targets = [...old, ...named.map((n) => ({ key: n.names.key, table: n.table }))];
  const readers = has.editors || o.write ? ["staff", "editor", "admin"] : READERS;
  const files = named.map(({ table, names }) => [
    `resources/${names.file}`,
    { content: resourceFile(describe(table, names, targets, source, o.write), NAME, readers) },
  ]);
  await writeFiles(o.folder, Object.fromEntries(files));
  for (const { names } of named) say`${green("✓")} Wrote resources/${names.file}`;
  say`\n  Add to ${bold("app.ts")}:\n`;
  for (const { names } of named) say`    ${importLine(names)}`;
  say`\n  ${dim("and inside resources:")}\n`;
  for (const { names } of named) say`    ${resourceEntry(names)},`;
  return 0;
}
