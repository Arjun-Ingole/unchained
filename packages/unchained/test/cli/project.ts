import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { SQL } from "bun";
import { copyEmpty } from "../empty-database.ts";
import { SERVERS, type Server, temporaryDatabase } from "../servers.ts";

const PACKAGE = join(import.meta.dir, "../..");
const ROOT = join(PACKAGE, "../..");
export const CLI = join(PACKAGE, "src/cli/cli.ts");

export const tempFolder = () => mkdtemp(join(tmpdir(), "unchained-cli-"));

export const unusedPort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/** Everything a test started, to end it also when the test fails. */
const started: (() => Promise<unknown>)[] = [];
export async function stopAll(): Promise<void> {
  for (const stop of started.splice(0).reverse()) await stop();
}

/**
 * A database that can be reached by address, like someone's own. Postgres is on a full server if
 * there is one, otherwise embedded.
 */
export function database(sql: string, kind: Server | "SQLite" = "Postgres") {
  if (kind === "SQLite") return inFile(sql);
  return SERVERS[kind] ? onServer(kind, sql) : embedded(sql);
}

async function inFile(sql: string) {
  const folder = await tempFolder();
  const path = join(folder, "my company.db");
  const db = new Database(path, { create: true });
  db.run(sql);
  db.close();
  started.push(() => rm(folder, { recursive: true }));
  return { url: `sqlite:${path}`, reset: async () => {} };
}

async function embedded(sql: string) {
  const db = await copyEmpty();
  await db.exec(sql);
  const port = await unusedPort();
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
  await server.start();
  started.push(async () => {
    await server.stop();
    await db.close();
  });
  return {
    url: `postgres://postgres:secret-password@127.0.0.1:${port}/postgres?sslmode=disable`,
    /** It is one session for all who connect, so the next one trips over what the last one left. */
    reset: () => db.exec("DEALLOCATE ALL"),
  };
}

async function onServer(server: Server, sql: string) {
  const { url, drop } = await temporaryDatabase(server);
  started.push(drop);
  const db = new SQL(url, { max: 1 });
  await db.unsafe(sql).simple();
  await db.close();
  return { url, reset: async () => {} };
}

export interface Ran {
  code: number;
  out: string;
}

/** Runs something to its end, with nothing of this process's own settings but the basics. */
export async function exec(
  command: string[],
  options: { cwd: string; env?: Record<string, string>; input?: string },
): Promise<Ran> {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...options.env },
    stdin: new Blob([options.input ?? ""]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out: out + err };
}

export const command = (args: string[], options: Parameters<typeof exec>[1]) =>
  exec([process.execPath, CLI, ...args], options);

/** Gives a project its packages from this repository, so tests need no network. */
export async function linkPackages(project: string): Promise<void> {
  const modules = join(project, "node_modules");
  await mkdir(modules);
  await symlink(PACKAGE, join(modules, "unchained"));
  await symlink(join(ROOT, "node_modules/@types"), join(modules, "@types"));
}

export const typecheck = (project: string) =>
  exec([join(ROOT, "node_modules/.bin/tsc"), "--noEmit"], { cwd: project });
export const lint = async (project: string) => {
  const files = [
    ...["app.ts", "main.ts"].map((f) => join(project, f)),
    ...(await readdir(join(project, "resources"))).map((f) => join(project, "resources", f)),
  ];
  const biome = join(ROOT, "node_modules/.bin/biome");
  return exec([biome, "check", `--config-path=${ROOT}`, ...files], { cwd: project });
};

/** The embedded database only takes one connection at a time. A real one is used as it is. */
async function oneConnection(project: string): Promise<void> {
  if (SERVERS.Postgres) return;
  const file = join(project, "main.ts");
  const code = await readFile(file, "utf8");
  await writeFile(file, code.replace("(DATABASE_URL)", "(DATABASE_URL, { max: 1 })"));
}

/** Starts a project the way its README says, and talks to it as its admin. */
export async function start(project: string) {
  await oneConnection(project);
  const port = await unusedPort();
  const origin = `http://localhost:${port}`;
  const child = Bun.spawn([process.execPath, "main.ts"], {
    cwd: project,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port) },
    stdout: "ignore",
    stderr: "pipe",
  });
  started.push(async () => {
    child.kill();
    await child.exited;
  });
  while (!(await fetch(`${origin}/api/signin`).catch(() => null))?.ok) {
    if (child.exitCode !== null) throw new Error(await new Response(child.stderr).text());
    await Bun.sleep(50);
  }
  const signIn = async (who: string) => {
    const login = await fetch(`${origin}/api/login`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: `${who}@example.test` }),
    });
    const cookie = login.headers.getSetCookie()[0]?.split(";")[0] ?? "";
    /** Reads, or with a body sends something. */
    return async (path: string, body?: object) => {
      const headers = { cookie, Origin: origin, "Content-Type": "application/json" };
      const post = { method: "POST", body: JSON.stringify(body) };
      const res = await fetch(origin + path, { headers, ...(body && post) });
      return { status: res.status, text: await res.text() };
    };
  };
  return { signIn };
}
