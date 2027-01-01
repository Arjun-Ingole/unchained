import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pglite } from "../src/db/pglite.ts";
import { type AppDef, Kernel } from "../src/index.ts";
import { emptyDatabase } from "./empty-database.ts";
import { SECRET } from "./setup.ts";

interface Somebody {
  email: string;
  name: string;
  roles: string[];
}

/** An example app without its web server, used as each of its people. */
export async function open(app: AppDef, people: Somebody[]) {
  const system = pglite(await emptyDatabase());
  const kernel = await Kernel.create(app, { system, secret: SECRET });
  for (const person of people) await kernel.store.people.upsert(person);

  const as = async (name: string) => {
    const person = people.find((p) => p.email.startsWith(`${name}@`));
    const human = await kernel.store.people.byEmail(person?.email ?? name);
    if (!human) throw new Error(`There is no ${name}`);
    return {
      human,
      list: async (resource: string, q = {}) =>
        (await kernel.records.list(human, resource, q)).rows,
      get: async (resource: string, id: string) => {
        const { values } = await kernel.records.get(human, resource, id);
        return values as Record<string, string | number | boolean | null>;
      },
      offered: async (resource: string, id: string) =>
        (await kernel.records.get(human, resource, id)).actions.map((a) => a.key),
      run: async (resource: string, id: string, action: string, input: object = {}) => {
        const { version } = await kernel.records.get(human, resource, id);
        const body = { input, version, reason: "Asked for in a test" };
        return kernel.actions.run(human, resource, id, action, body);
      },
      approve: (request: string) => kernel.approvals.decide(human, request, true),
      dashboard: (name: string) => kernel.dashboards.get(human, name),
    };
  };
  return { kernel, as };
}

/** Starts an example the way people do, in an empty folder, and signs someone in. */
export async function start(main: string, email: string) {
  const folder = await mkdtemp(join(tmpdir(), "unchained-example-"));
  const free = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = String(free.port);
  await free.stop(true);
  const server = Bun.spawn([process.execPath, main], {
    env: { ...process.env, PORT: port, DATA_DIR: folder },
    stdout: "pipe",
    stderr: "inherit",
  });
  try {
    const { value } = await server.stdout.getReader().read();
    const origin = `http://localhost:${port}`;
    const page = await fetch(origin);
    const login = await fetch(`${origin}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email }),
    });
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    const me = await (await fetch(`${origin}/api/me`, { headers: { cookie } })).json();
    return { said: new TextDecoder().decode(value), status: page.status, me };
  } finally {
    server.kill();
    await server.exited;
    await rm(folder, { recursive: true, force: true });
  }
}
