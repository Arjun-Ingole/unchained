import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Files } from "./project-files.ts";
import { Problem } from "./terminal.ts";

/** Stops if the folder has something in it. Checked first, so nobody answers questions in vain. */
export function checkEmpty(folder: string): void {
  let inside: string[] = [];
  try {
    if (existsSync(folder)) inside = readdirSync(folder);
  } catch {
    throw new Problem(`${folder} isn't a folder.`);
  }
  if (inside.some((name) => name !== ".git" && name !== ".DS_Store")) {
    throw new Problem(`${folder} already has files in it.`, ["Choose a new or empty folder."]);
  }
}

/** Writes new files. One that exists, even a link to nowhere, is an error and stays as it is. */
export async function writeFiles(folder: string, files: Files): Promise<void> {
  for (const [name, { content, secret }] of Object.entries(files)) {
    const path = join(folder, name);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, content, { flag: "wx", mode: secret ? 0o600 : 0o644 });
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
      throw new Problem(`${path} already exists. It was left as it is.`);
    }
  }
}
