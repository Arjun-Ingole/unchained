import { afterAll, describe, expect, test } from "bun:test";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Glob } from "bun";
import {
  command,
  database,
  exec,
  linkPackages,
  lint,
  start,
  tempFolder,
  typecheck,
} from "./project.ts";
import { ATTACKS, clinic, hostile, legacy, saas, shop } from "./schemas.ts";

const folder = await tempFolder();
afterAll(() => rm(folder, { recursive: true, force: true }));

interface Me {
  resources: { name: string; label: string; columns: { name: string; sensitive: boolean }[] }[];
}

/** Makes a project with the command itself and checks its code. */
async function generate(name: string, sql: string, args: string[] = []) {
  const db = await database(sql);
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
  if (sql !== hostile) expect(style).toMatchObject({ code: 0 });
  const file = (path: string) => readFile(join(project, path), "utf8");
  return { db, project, made, file };
}

/** Also runs it, and opens every list and record. */
async function build(name: string, sql: string, args: string[] = []) {
  const { db, project, ...made } = await generate(name, sql, args);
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
  const done = async () => {
    await app.stop();
    await db.close();
  };
  return { ...made, project, me, pages, staff, done };
}

const names = (me: Me) => me.resources.map((r) => r.name).sort();

describe("a generated project type-checks, starts and shows", () => {
  test("a shop, with changes allowed", async () => {
    const p = await build("shop", shop, ["--write"]);
    expect(names(p.me)).toEqual(["customers", "orders", "products"]);
    expect(p.made.out).toContain("order_items: its key has 2 columns");
    expect(p.pages.customers).not.toContain("never-show-this");
    expect(p.pages.orders).toContain("Ada Berg");
    expect(p.pages.orders).not.toContain("4242");
    expect(await p.file("resources/products.ts")).toContain("archive: { set: { is_active: false }");
    expect(await p.file("resources/customers.ts")).toContain("nothing fills in password_hash");
    await p.done();
  });

  test("a SaaS with organisations, members and a second schema", async () => {
    const p = await build("saas", saas);
    expect(names(p.me)).toEqual(["membership", "organization", "subscriptions", "user"]);
    expect(p.made.out).toContain("2 schemas");
    expect(p.pages.membership).toContain("Harbor");
    expect(p.pages.subscriptions).toContain("Harbor");
    expect(p.pages.user).not.toContain("never-show-this");
    await p.done();
  });

  test("a clinic, where staff can't see what is private", async () => {
    const p = await build("clinic", clinic);
    expect(names(p.me)).toEqual(["appointments", "patients", "practitioners", "rooms"]);
    const hidden = p.me.resources.find((r) => r.name === "patients")?.columns;
    expect(hidden?.flatMap((c) => (c.sensitive ? [c.name] : [])).sort()).toEqual([
      ...["allergies", "blood_type", "date_of_birth", "national_id"],
    ]);
    const list = await p.staff("/api/r/patients");
    const { id } = JSON.parse(list.text).rows[0];
    const record = await p.staff(`/api/r/patients/${id}`);
    expect(record.status).toBe(200);
    expect(list.text + record.text).not.toMatch(/never-show-this|1988/);
    await p.done();
  });

  test("a messy legacy database", async () => {
    const p = await build("legacy", legacy, ["--write"]);
    expect(names(p.me)).toEqual([
      ...["class", "customer_master", "only_key", "order", "t_2023_imports", "table"],
    ]);
    expect(p.made.out).toContain("audit_trail: it has no primary key");
    expect(p.made.out).toContain("there is a dot in its name");
    expect(p.pages.customer_master).not.toContain("never-show-this");
    expect(p.pages.order).toContain("Kestrel");
    await p.done();
  });

  test("names that try to run as code are only ever names", async () => {
    const p = await build("hostile", hostile, ["--write"]);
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
      (f) => !f.startsWith("node_modules"),
    );
    for (const f of code) expect(f).toMatch(/^(resources\/)?[a-z0-9-]+\.(ts|json)$|^README\.md$/);
    for (const f of code) {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: nor here, where it hides code
      expect(await p.file(f)).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u202e\u2066]/);
    }
    await p.done();
  });
});

describe("a new project is safe from the start", () => {
  test("nobody can change anything unless asked, agents are off and the address stays in .env", async () => {
    const p = await generate("quiet", shop);
    await p.db.close();
    const files = ["app.ts", "main.ts", "resources/customers.ts", "resources/orders.ts"];
    const code = (await Promise.all(files.map(p.file))).join("\n");
    expect(code).not.toMatch(/\b(create|edit|archive|export|agents|actions):/);
    const rest = await Promise.all(["README.md", ".env.example", "package.json"].map(p.file));
    expect(code + rest.join("\n") + p.made.out).not.toMatch(/secret-password|never-show-this/);
    expect(await p.file(".env")).toContain(p.db.url);
    expect((await stat(join(p.project, ".env"))).mode & 0o777).toBe(0o600);
    expect(await p.file(".gitignore")).toContain(".env\n");
    expect(await p.file(".env")).toMatch(/UNCHAINED_SECRET=[0-9a-f]{64}\n/);
  });

  test("the sample works without a database", async () => {
    const made = await command(["new", "sample", "--sample", "--no-install"], { cwd: folder });
    expect(made).toMatchObject({ code: 0 });
    const project = join(folder, "sample");
    await linkPackages(project);
    const [types, app] = await Promise.all([typecheck(project), start(project)]);
    expect(types).toEqual({ code: 0, out: "" });
    const staff = await app.signIn("staff");
    expect((await staff("/api/r/bookings")).text).toContain("Maya Lindqvist");
    expect((await staff("/api/r/customers")).text).not.toMatch(/19[789]\d-/);
    await app.stop();
  });
});
