import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { PACKED } from "../../src/cli/framework.ts";
import { SERVERS } from "../servers.ts";
import { projects } from "./generated.ts";
import { exec } from "./project.ts";
import { ATTACKS, hostile } from "./schemas.ts";

const { build } = await projects();

describe("a generated project type-checks, starts and shows", () => {
  for (const kind of ["Postgres", "MySQL", "MariaDB", "SQLite"] as const) {
    const missing = (kind === "MySQL" || kind === "MariaDB") && !SERVERS[kind];
    test.skipIf(missing)(
      `names in ${kind} that try to run as code are only ever names`,
      async () => {
        const sql = hostile(
          kind === "Postgres" ? "postgres" : kind === "SQLite" ? "sqlite" : "mysql",
        );
        const p = await build(`hostile-${kind}`.toLowerCase(), sql, ["--write"], kind);
        // A table with a dot in its name can't be used, but its columns could be anywhere.
        const usable = ATTACKS.filter((a) => !a.includes("."));
        expect(p.me.resources).toHaveLength(usable.length + 1);
        // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what must not be there
        expect(p.made.out).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u202e\u2066]/);
        for (const r of p.me.resources) expect(p.pages[r.name]).toContain('"id":"1"');
        const check = 'await import("./app.ts"); process.exit("pwned" in globalThis ? 3 : 0)';
        expect(await exec([process.execPath, "-e", check], { cwd: p.project })).toMatchObject({
          code: 0,
        });
        const code = (await Array.fromAsync(new Glob("**/*").scan({ cwd: p.project }))).filter(
          // Besides packages, the only file without names from the database is our own packed copy.
          (f) => !f.startsWith("node_modules") && f !== PACKED,
        );
        for (const f of code)
          expect(f).toMatch(/^(resources\/)?[a-z0-9-]+\.(ts|json)$|^README\.md$/);
        for (const f of code) {
          // biome-ignore lint/suspicious/noControlCharactersInRegex: nor here, where it hides code
          expect(await p.file(f)).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u202e\u2066]/);
        }
      },
    );
  }
});
