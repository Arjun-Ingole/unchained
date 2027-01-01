import { cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { exec, tempFolder } from "../cli/project.ts";
import { type Block, blocks, optionTables, PAGES, ROOT } from "./markdown.ts";

const PACKAGE = join(ROOT, "packages/unchained");
const SHOP = join(import.meta.dir, "shop");

/** What an example that only shows a part is put into, by the name in `<!-- in: … -->`. */
const WRAPPERS: Record<string, (code: string) => string> = {
  ...Object.fromEntries(
    ["customers", "subscriptions", "orders"].map((name) => [
      name,
      (code: string) => `import { action, AppError, resource, type Scope } from "unchained";
import { z } from "zod";
import { bases } from "./app-base.ts";
void [action, AppError, z];
export type { Scope };
export const change = { ${name}: resource({ ...bases.${name},\n${code}\n}) };`,
    ]),
  ),
  app: (code) => `import { type AppDef, type Db, endpoint, postgres } from "unchained";
import { z } from "zod";
import { base } from "./app-base.ts";
void [endpoint, postgres, z];
export const definition = (main: Db): AppDef => ({ ...base(main),\n${code}\n});`,
  serve: (code) => `import { google, postgres, serve, type ServeOptions } from "unchained";
import { app } from "./app-base.ts";
void google;
declare const options: ServeOptions, main: ReturnType<typeof postgres>;
await serve(app(main), { ...options,\n${code}\n});`,
  kernel: (code) =>
    `import type { Kernel } from "unchained";\ndeclare const kernel: Kernel;\n${code}`,
};

export interface Sample {
  block: Block;
  /** Where its code is, as part of a project. */
  file: string;
}
const folderOf = (page: string) => page.replace(/\.md$/, "").replaceAll("/", "-");

function sampleCode(b: Block): string {
  if (b.mark?.kind !== "in") return b.code;
  const wrap = WRAPPERS[b.mark.value];
  if (!wrap) throw new Error(`${b.page}:${b.line} is in "${b.mark.value}", which doesn't exist`);
  return wrap(b.code);
}

/** Fails to compile unless the table lists every option of the type, and nothing else. */
const optionsCheck = (type: string, names: string[]) =>
  `import type { ${[...new Set(type.match(/\b(?!Extract|NonNullable)[A-Z]\w+/g))].join(", ")} } from "unchained";
type T = ${type};\ntype Keys<X> = X extends unknown ? keyof X : never;
export const documented: Record<Keys<T>, true> = { ${names.map((n) => `${n}: true`).join(", ")} };`;

/** Writes every example to disk, in one project per page. */
export async function writeSamples() {
  const folder = await tempFolder();
  const modules = join(folder, "node_modules");
  await mkdir(modules);
  for (const name of ["react", "zod"]) {
    await symlink(join(PACKAGE, "node_modules", name), join(modules, name));
  }
  await symlink(PACKAGE, join(modules, "unchained"));
  await symlink(join(ROOT, "node_modules/@types"), join(modules, "@types"));
  const config = {
    extends: join(ROOT, "tsconfig.json"),
    include: ["."],
    exclude: ["node_modules"],
  };
  await writeFile(join(folder, "tsconfig.json"), JSON.stringify(config));

  const samples: Sample[] = [];
  const add = async (path: string, code: string) => {
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, code);
    return file;
  };
  // The interface guide is about code inside this repository, and shows parts of it.
  for (const page of PAGES.filter((p) => p !== "docs/UI.md")) {
    const own = folderOf(page);
    const code = blocks(page).filter((b) => /^tsx?$/.test(b.language) && b.mark?.kind !== "skip");
    const tables = optionTables(page);
    if (!code.length && !tables.length) continue;
    await mkdir(join(folder, own));
    await cp(join(SHOP, "app.ts"), join(folder, own, "app-base.ts"));
    await cp(join(SHOP, "app.ts"), join(folder, own, "app.ts"));
    for (const [i, b] of code.entries()) {
      const name = b.mark?.kind === "file" ? b.mark.value : `sample-${i}.${b.language}`;
      // A module, so that the names in one example don't clash with those in another.
      const file = await add(`${own}/${name}`, `${sampleCode(b)}\nexport {};\n`);
      samples.push({ block: b, file });
    }
    for (const [i, t] of tables.entries()) {
      await add(`${own}/options-${i}.ts`, optionsCheck(t.type, t.names));
    }
  }
  /** What an example on this page exports, by something that stands in its code. */
  const exported = (page: string, part: string) => {
    const found = samples.find((s) => s.block.page === page && s.block.code.includes(part));
    if (!found) throw new Error(`${page} has no example with "${part}"`);
    return import(found.file);
  };
  return { folder, samples, exported, remove: () => rm(folder, { recursive: true }) };
}

export const typecheck = (folder: string) =>
  exec([join(ROOT, "node_modules/.bin/tsc"), "--noEmit", "--pretty", "false"], { cwd: folder });
