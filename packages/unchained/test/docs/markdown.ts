import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

export const ROOT = join(import.meta.dir, "../../../..");

/** The pages people read. Research notes are left out: they describe other products. */
export const PAGES = [
  ...readdirSync(ROOT).filter((f) => f.endsWith(".md")),
  ...readdirSync(join(ROOT, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `docs/${f}`),
  ...readdirSync(join(ROOT, "examples"))
    .map((name) => `examples/${name}/README.md`)
    .filter((page) => existsSync(join(ROOT, page))),
];
export const read = (page: string) => readFileSync(join(ROOT, page), "utf8");

/** A block of code, and the comment right above it that says how to read it. */
export interface Block {
  page: string;
  line: number;
  language: string;
  code: string;
  /** From `<!-- file: app.ts -->` or `<!-- in: orders -->`. GitHub doesn't show these. */
  mark: { kind: string; value: string } | null;
}

export function blocks(page: string): Block[] {
  const text = read(page);
  const found = text.matchAll(/(?:^<!-- (\w+): ([^\n]+) -->\n)?^( *)```(\w+)\n(.*?)^ *```$/gms);
  return [...found].map((m) => {
    const [, kind, value = "", indent = "", language = "", code = ""] = m;
    return {
      ...{ page, language, line: text.slice(0, m.index).split("\n").length },
      code: code.replaceAll(new RegExp(`^${indent}`, "gm"), ""),
      mark: kind ? { kind, value } : null,
    };
  });
}

/** Tables marked with `<!-- options: SomeType -->`, and the names in their first column. */
export function optionTables(page: string) {
  const found = read(page).matchAll(/^<!-- options: (.+) -->\n((?:\|.*\n?)+)/gm);
  return [...found].map(([, type = "", table = ""]) => ({
    type,
    names: [...table.matchAll(/^\| `(\w+)`/gm)].map((m) => m[1] as string),
  }));
}

/** The address GitHub gives a heading. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replaceAll(" ", "-");

const withoutCode = (text: string) => text.replace(/^ *```.*?^ *```$|<!--.*?-->/gms, "");
export const anchors = (page: string) =>
  [...withoutCode(read(page)).matchAll(/^#+ (.+)$/gm)].map((m) => anchor(m[1] as string));

/** Links to other files and headings, and pictures, of this repository, as paths from its root. */
export function links(page: string): { to: string; anchor: string | undefined }[] {
  const text = withoutCode(read(page));
  const pictures = [...text.matchAll(/ (?:src|srcset)="([^"]+)"/g)];
  return [...text.matchAll(/\]\(([^)\s]+)\)/g), ...pictures].flatMap(([, href = ""]) => {
    if (/^(https?|mailto):/.test(href)) return [];
    const [path, hash] = href.split("#");
    const to = path ? relative(ROOT, join(ROOT, dirname(page), path)) : page;
    return [{ to, anchor: hash }];
  });
}
