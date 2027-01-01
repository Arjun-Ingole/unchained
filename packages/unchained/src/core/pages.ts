import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { hasRole } from "./access.ts";
import type { App } from "./compile.ts";
import type { Human } from "./define.ts";
import type { PageDef } from "./extend.ts";

/** The app's own pages. This decides who gets a link; the API decides who gets data. */
export class Pages {
  private defs: [string, PageDef][];
  /** The source file of each page, for bundling. */
  readonly files: Record<string, string> = {};

  constructor(app: App) {
    this.defs = Object.entries(app.pages ?? {});
    for (const [name, p] of this.defs) {
      const fail = (message: string): never => {
        throw new Error(`Page "${name}": ${message}`);
      };
      if (!/^[a-z][a-z0-9_]*$/.test(name)) fail("names must be lower_snake_case");
      if (!p.read.length) fail("has no roles in read");
      const file = p.component.startsWith("file:") ? fileURLToPath(p.component) : p.component;
      // A relative path can't work: nobody knows which file it was written in.
      if (!isAbsolute(file)) fail('use import.meta.resolve("./page.tsx") for component');
      if (!existsSync(file)) fail(`${file} does not exist`);
      this.files[name] = file;
    }
  }

  list(h: Human) {
    return this.defs
      .filter(([, p]) => hasRole(h, p.read))
      .map(([name, p]) => ({ name, label: p.label, description: p.description ?? "" }));
  }
}
