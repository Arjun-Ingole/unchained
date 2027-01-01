import { createServer } from "node:net";
import { clean, cyan, dim, green, Problem, say } from "./terminal.ts";

/** Settings of the shell this command runs in must not replace those in the project's .env. */
function environment(): Record<string, string | undefined> {
  const own = ["DATABASE_URL", "SYSTEM_DATABASE_URL", "UNCHAINED_SECRET", "PORT", "NODE_ENV"];
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !own.includes(name)));
}

const isFree = (port: number, host: string) =>
  new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once("error", (e: { code?: string }) => resolve(e.code !== "EADDRINUSE"));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });

/** The first port from 3000 that nothing else on this computer uses. */
export async function freePort(from = 3000): Promise<number> {
  for (let port = from; port < from + 100; port++) {
    if ((await isFree(port, "127.0.0.1")) && (await isFree(port, "::1"))) return port;
  }
  return from;
}

export async function install(folder: string): Promise<void> {
  const child = Bun.spawn([process.execPath, "install"], {
    ...{ cwd: folder, env: environment(), stdin: "ignore", stdout: "ignore", stderr: "pipe" },
  });
  const errors = await new Response(child.stderr as ReadableStream).text();
  if ((await child.exited) === 0) return;
  const why = errors.split("\n").filter((l) => /error/i.test(l));
  throw new Problem("The project is ready, but its packages couldn't be installed.", [
    ...why.slice(0, 3).map((l) => clean(l)),
    `Try again with: cd ${folder} && bun install`,
  ]);
}

/** Runs the new app until it is stopped, and says when it can be opened. */
export async function run(folder: string, port: number, began: number): Promise<number> {
  const child = Bun.spawn([process.execPath, "--watch", "--no-clear-screen", "main.ts"], {
    ...{ cwd: folder, env: environment(), stdin: "ignore", stdout: "inherit", stderr: "inherit" },
  });
  const stop = () => child.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const origin = `http://localhost:${port}`;
  while (child.exitCode === null) {
    const ready = await fetch(`${origin}/api/signin`).then(
      (r) => r.ok,
      () => false,
    );
    if (ready) {
      const seconds = Math.round((performance.now() - began) / 1000);
      say`${green("✓")} Ready after ${seconds} seconds. Open ${cyan(origin)}`;
      say`  ${dim("Changes to the code show up by themselves. Press Ctrl+C to stop.")}`;
      break;
    }
    await Bun.sleep(100);
  }
  return child.exited;
}
