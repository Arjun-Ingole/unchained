import { afterAll, afterEach, expect } from "bun:test";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Server } from "../servers.ts";
import {
  command,
  database,
  linkPackages,
  lint,
  start,
  stopAll,
  tempFolder,
  typecheck,
} from "./project.ts";

type Kind = Server | "SQLite";
interface Me {
  resources: { name: string; label: string; columns: { name: string; sensitive: boolean }[] }[];
}

/**
 * Makes projects for the tests of one file, in a folder that is removed afterwards. They take
 * long, so the tests are in several files that run side by side.
 */
export async function projects() {
  const folder = await tempFolder();
  afterEach(stopAll);
  afterAll(() => rm(folder, { recursive: true, force: true }));

  /** Makes a project with the command itself and checks its code. */
  async function generate(name: string, sql: string, args: string[] = [], kind?: Kind) {
    const db = await database(sql, kind);
    const project = join(folder, name);
    const made = await command(["new", name, "--yes", "--no-install", ...args], {
      cwd: folder,
      env: { DATABASE_URL: db.url },
    });
    expect(made).toMatchObject({ code: 0 });
    await linkPackages(project);
    const [types, style] = await Promise.all([typecheck(project), lint(project)]);
    expect(types).toEqual({ code: 0, out: "" });
    // A formatter would quote names full of quotes differently. That is the least of their problems.
    if (!name.startsWith("hostile")) expect(style).toMatchObject({ code: 0 });
    const file = (path: string) => readFile(join(project, path), "utf8");
    return { db, project, made, file };
  }

  /** Also runs it, and opens every list and record. */
  async function build(name: string, sql: string, args: string[] = [], kind?: Kind) {
    const { db, project, ...made } = await generate(name, sql, args, kind);
    await db.reset();
    const app = await start(project);
    const admin = await app.signIn("admin");
    const me = JSON.parse((await admin("/api/me")).text) as Me;
    const pages: Record<string, string> = {};
    expect((await admin("/")).text).toContain("<html");
    for (const r of me.resources) {
      const list = await admin(`/api/r/${r.name}`);
      expect([r.name, list.status]).toEqual([r.name, 200]);
      pages[r.name] = list.text;
      for (const { id } of JSON.parse(list.text).rows as { id: string }[]) {
        const record = await admin(`/api/r/${r.name}/${encodeURIComponent(id)}`);
        expect([r.name, record.status]).toEqual([r.name, 200]);
      }
      const search = await admin(`/api/r/${r.name}?search=a`);
      expect([r.name, search.status]).toEqual([r.name, 200]);
    }
    const staff = await app.signIn("staff");
    return { ...made, project, me, pages, staff, editor: () => app.signIn("editor") };
  }
  return { folder, generate, build };
}

/** Changes the first record of a list, and returns it as it is afterwards. */
export async function change(p: Built, resource: string, action: string, input: object = {}) {
  const editor = await p.editor();
  const [{ id }] = JSON.parse(p.pages[resource] ?? "").rows;
  const at = `/api/r/${resource}/${id}`;
  const { version } = JSON.parse((await editor(at)).text);
  const done = await editor(`${at}/${action}`, { input, version, reason: "Agreed by phone" });
  expect(done).toMatchObject({ status: 200 });
  return JSON.parse((await editor(at)).text).values;
}
type Built = Awaited<ReturnType<Awaited<ReturnType<typeof projects>>["build"]>>;

export const names = (me: Me) => me.resources.map((r) => r.name).sort();
