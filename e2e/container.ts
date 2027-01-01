/*
 * Puts deploy/ into a new project the way docs/deploying.md says, builds its image, and starts it
 * next to the Postgres from compose.yaml. Needs Docker. Everything it makes is removed afterwards.
 *
 *   bun e2e/container.ts
 */
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const folder = await mkdtemp(join(tmpdir(), "unchained-container-"));
const project = join(folder, "tools");
const name = `unchained-e2e-${crypto.randomUUID().slice(0, 8)}`;
const secret = () => crypto.randomUUID().replaceAll("-", "");

/** Runs a command and returns what it printed, or stops with everything it said. */
async function run(command: string[], cwd = project): Promise<string> {
  const child = Bun.spawn(command, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`${command.slice(0, 8).join(" ")} failed:\n${out}${err}`);
  return out + err;
}
const compose = (...args: string[]) =>
  run(["docker", "compose", "--project-name", name, "--env-file", ".env.production", ...args]);
/** Runs code inside the container that is already running. */
const inside = (code: string) => compose("exec", "-T", "app", "bun", "-e", code);

async function check(what: string, fn: () => Promise<boolean>) {
  if (!(await fn())) throw new Error(`Not true: ${what}`);
  console.log(`ok    ${what}`);
}

const RECORDS = secret();
const SETTINGS = {
  ORIGIN: "https://tools.example.com",
  // The made-up data goes next to the app's own records. A real app has a database of its own.
  DATABASE_URL: `postgres://unchained:${RECORDS}@records:5432/unchained`,
  UNCHAINED_SECRET: secret() + secret(),
  ...{ GOOGLE_CLIENT_ID: "made-up", GOOGLE_CLIENT_SECRET: "made-up" },
  ...{ COMPANY_DOMAIN: "example.com", ADMIN_EMAIL: "you@example.com" },
  RECORDS_PASSWORD: RECORDS,
};
const FILL = `import { postgres } from "unchained"; import { fill } from "./sample.ts";
  const db = postgres(process.env.DATABASE_URL); await fill(db); await db.close();`;

let failed = false;
try {
  const cli = join(ROOT, "packages/unchained/src/cli/cli.ts");
  await run([process.execPath, cli, "new", project, "--sample", "--yes", "--no-start"], folder);
  await cp(join(ROOT, "deploy"), project, { recursive: true });
  const lines = Object.entries(SETTINGS).map(([key, value]) => `${key}=${value}\n`);
  await Bun.write(join(project, ".env.production"), lines.join(""));

  await compose("build", "app");
  console.log("ok    the image builds");
  await compose("run", "--rm", "-T", "app", "bun", "-e", FILL);
  await compose("up", "--detach", "--wait", "--wait-timeout", "120", "app");
  console.log("ok    it starts, and its own health check passes");

  await check("/healthz answers", async () =>
    (
      await inside(`console.log(await (await fetch("http://127.0.0.1:3000/healthz")).text())`)
    ).includes("ok"),
  );
  await check("it says where it runs", async () =>
    (await compose("logs", "app")).includes("Running at https://tools.example.com"),
  );
  await check("it serves the interface", async () =>
    (
      await inside(
        `console.log(await (await fetch("http://127.0.0.1:3000/", { headers: { Host: "tools.example.com" } })).text())`,
      )
    ).includes("<html"),
  );
  await check("it isn't root, and can't change its own code", async () => {
    const write = `try { await Bun.write("/app/server.ts", ""); console.log("wrote"); }
      catch { console.log("user", process.getuid()); }`;
    return (await inside(write)).includes("user 1000");
  });
  await check("no secrets got into the image", async () =>
    (await inside(`console.log(await Bun.file("/app/.env.production").exists())`)).includes(
      "false",
    ),
  );
} catch (e) {
  failed = true;
  console.log(`FAIL  ${(e as Error).message}`);
  console.log(await compose("logs", "--tail", "50").catch(() => ""));
} finally {
  await compose("down", "--volumes", "--rmi", "local").catch(() => {});
  await rm(folder, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
