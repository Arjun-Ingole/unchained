import { afterAll, beforeAll, expect, test } from "bun:test";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { command, linkPackages, tempFolder, typecheck, unusedPort } from "../cli/project.ts";
import { SERVERS, temporaryDatabase } from "../servers.ts";
import { ROOT } from "./markdown.ts";

/* The files in deploy/, put into a new project the way docs/deploying.md says. */

let folder: string;
let project: string;
beforeAll(async () => {
  folder = await tempFolder();
  project = join(folder, "my-tools");
  const made = await command(["new", project, "--sample", "--yes", "--no-install"], {
    cwd: folder,
  });
  expect(made.code).toBe(0);
  await cp(join(ROOT, "deploy"), project, { recursive: true });
  await linkPackages(project);
});
afterAll(() => rm(folder, { recursive: true }));

const file = (name: string) => Bun.file(join(project, name)).text();

test("the production entry fits a new project", async () => {
  expect((await typecheck(project)).out).toBe("");
});

test("every setting is explained, and the image has the tested version of Bun", async () => {
  const used = [...(await file("server.ts")).matchAll(/setting\("(\w+)"\)/g)].map((m) => m[1]);
  const given = [...(await file("production.env.example")).matchAll(/^(\w+)=/gm)].map((m) => m[1]);
  const compose = await file("compose.yaml");
  expect(compose).toContain("SYSTEM_DATABASE_URL:");
  expect(used.filter((name) => !given.includes(name))).toEqual(["SYSTEM_DATABASE_URL"]);

  const { packageManager } = await Bun.file(join(ROOT, "package.json")).json();
  const images = [...(await file("Dockerfile")).matchAll(/^FROM (\S+)/gm)].map((m) => m[1]);
  expect(images).toHaveLength(2);
  expect(images[0]).toBe(images[1] as string);
  expect(images[0]).toStartWith(`oven/${packageManager.replace("@", ":")}-`);
});

test("files with secrets or local data don't get into the image", async () => {
  const ignored = (await file(".dockerignore")).split("\n");
  for (const name of [".env", ".env.*", ".data", ".git", "node_modules"]) {
    expect(ignored).toContain(name);
  }
});

test.skipIf(!SERVERS.Postgres)("starts on a server, answers and stops cleanly", async () => {
  const [main, system] = [await temporaryDatabase("Postgres"), await temporaryDatabase("Postgres")];
  const port = await unusedPort();
  const settings = {
    PORT: String(port),
    ...{ PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" },
    ...{ DATABASE_URL: main.url, SYSTEM_DATABASE_URL: system.url },
    ...{ UNCHAINED_SECRET: crypto.randomUUID() + crypto.randomUUID() },
    ...{ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" },
    ...{ COMPANY_DOMAIN: "example.com", ADMIN_EMAIL: "you@example.com" },
    ORIGIN: "https://tools.example.com",
  };
  const fill = `import { postgres } from "unchained"; import { fill } from "./sample.ts";
    const db = postgres(process.env.DATABASE_URL); await fill(db); await db.close();`;
  const run = (args: string[]) =>
    Bun.spawn([process.execPath, ...args], {
      ...{ cwd: project, env: settings, stdout: "pipe", stderr: "inherit" },
    });
  expect(await run(["-e", fill]).exited).toBe(0);
  const app = run(["server.ts"]);
  try {
    const { value } = await app.stdout.getReader().read();
    expect(new TextDecoder().decode(value)).toContain("Running at https://tools.example.com");
    expect(await (await fetch(`http://127.0.0.1:${port}/healthz`)).text()).toBe("ok");
    const info = await fetch(`http://127.0.0.1:${port}/api/signin`, {
      headers: { Host: "tools.example.com" },
    });
    expect(await info.json()).toMatchObject({ provider: "Google" });
    app.kill("SIGTERM");
    expect(await app.exited).toBe(0);
  } finally {
    app.kill("SIGKILL");
    await app.exited;
    await Promise.all([main.drop(), system.drop()]);
  }
});
