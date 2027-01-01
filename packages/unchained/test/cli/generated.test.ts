import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Glob } from "bun";
import { PACKED } from "../../src/cli/framework.ts";
import { SERVERS, type Server } from "../servers.ts";
import {
  command,
  database,
  exec,
  linkPackages,
  lint,
  start,
  stopAll,
  tempFolder,
  typecheck,
} from "./project.ts";
import { ATTACKS, clinic, hostile, legacy, library, orm, saas, school, shop } from "./schemas.ts";

const folder = await tempFolder();
afterEach(stopAll);
afterAll(() => rm(folder, { recursive: true, force: true }));

type Kind = Server | "SQLite";
interface Me {
  resources: { name: string; label: string; columns: { name: string; sensitive: boolean }[] }[];
}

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

/** Changes the first record of a list, and returns it as it is afterwards. */
async function change(p: Built, resource: string, action: string, input: object = {}) {
  const editor = await p.editor();
  const [{ id }] = JSON.parse(p.pages[resource] ?? "").rows;
  const at = `/api/r/${resource}/${id}`;
  const { version } = JSON.parse((await editor(at)).text);
  const done = await editor(`${at}/${action}`, { input, version, reason: "Agreed by phone" });
  expect(done).toMatchObject({ status: 200 });
  return JSON.parse((await editor(at)).text).values;
}
type Built = Awaited<ReturnType<typeof build>>;

const names = (me: Me) => me.resources.map((r) => r.name).sort();

describe("a generated project type-checks, starts and shows", () => {
  test("a shop, with changes allowed", async () => {
    const p = await build("shop", shop, ["--write"]);
    expect(names(p.me)).toEqual(["customers", "order_items", "orders", "products"]);
    expect(p.pages.customers).not.toContain("never-show-this");
    expect(p.pages.orders).toContain("Ada Berg");
    expect(p.pages.orders).not.toContain("4242");
    expect(await p.file("resources/products.ts")).toContain("archive: { set: { is_active: false }");
    expect(await p.file("resources/customers.ts")).toContain("nothing fills in password_hash");
  });

  test("tables whose keys and times the app fills in, a key of two columns and a view", async () => {
    const p = await build("orm", orm, ["--write"]);
    expect(names(p.me)).toEqual(["account", "regions", "seats", "tickets"]);
    const editor = await p.editor();
    const create = async (resource: string, input: object) => {
      const made = await editor(`/api/r/${resource}`, { input, reason: "A new customer" });
      expect([resource, made.status, made.text]).toEqual([resource, 200, expect.any(String)]);
      const id = JSON.parse(made.text).record as string;
      const at = `/api/r/${resource}/${encodeURIComponent(id)}`;
      return { id, values: JSON.parse((await editor(at)).text).values };
    };
    const account = await create("account", { name: "Kestrel", plan: "team", tags: ["new"] });
    expect(account.id).toMatch(/^c[0-9a-z]{24}$/);
    expect(account.values).toMatchObject({ plan: "team", tags: ["new"] });
    const moved = await change(p, "account", "edit", { name: "Harbour" });
    expect(moved.updatedAt).not.toBe(moved.createdAt);
    const ticket = await create("tickets", { subject: "Help", accountId: account.id });
    expect(ticket.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(ticket.values.created_at).toBe(ticket.values.updated_at);
    const seat = await create("seats", { account_id: account.id, ticket_id: ticket.id });
    expect(seat.id).toBe(`${account.id},${ticket.id}`);
    expect((await create("regions", { code: "N", name: "North" })).id).toBe("N");
    const file = await p.file("resources/tickets.ts");
    expect(file).toContain("import { now, resource, uuid } from");
    expect(file).toContain("defaults: { id: uuid, created_at: now }");
    expect(file).toContain("touch: { updated_at: now }");
    expect(file).toContain('price_cents: { format: { currency: "currency", cents: true } }');

    const view = await build("view", orm, ["--write", "--tables", "open_tickets"]);
    expect(names(view.me)).toEqual(["open_tickets"]);
    const code = await view.file("resources/open-tickets.ts");
    expect(code).toContain('primaryKey: "id"');
    expect(code).not.toMatch(/\b(create|edit|defaults|touch):/);
  });

  test("a SaaS with organisations, members and a second schema", async () => {
    const p = await build("saas", saas);
    expect(names(p.me)).toEqual(["membership", "organization", "subscriptions", "user"]);
    expect(p.made.out).toContain("2 schemas");
    expect(p.pages.membership).toContain("Harbor");
    expect(p.pages.subscriptions).toContain("Harbor");
    expect(p.pages.user).not.toContain("never-show-this");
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
  });

  for (const kind of ["MySQL", "MariaDB"] as const) {
    test.skipIf(!SERVERS[kind])(`a school on ${kind}`, async () => {
      const p = await build(`school-${kind}`.toLowerCase(), school, ["--write"], kind);
      expect(names(p.me)).toEqual([
        ...["badges", "courses", "door_log", "enrolments", "order", "teachers"],
      ]);
      expect(p.made.out).toContain("can do anything");
      expect(p.pages.teachers).not.toContain("never-show-this");
      // Keys that are bytes still link to a record with a name.
      expect(p.pages.enrolments).toContain("Pottery");
      const courses = await p.file("resources/courses.ts");
      expect(courses).toContain('table: "courses"');
      expect(courses).toContain('links: { teacher_id: "teachers" }');
      expect(courses).toContain("isn't text or a number: cover, place");
      expect(await p.file("resources/badges.ts")).toContain(
        "can't be added here: MySQL doesn't say",
      );
      const log = await p.file("resources/door-log.ts");
      expect(log).toContain("can't be changed here: only tables with transactions");
      expect(log).not.toMatch(/\b(create|edit):/);
      const [course] = JSON.parse(p.pages.courses ?? "").rows;
      const input = { course_id: course.id, student: "Zara Khan", seats: "1" };
      const added = await (await p.editor())("/api/r/enrolments", {
        ...{ input, reason: "Signed up at the desk" },
      });
      expect(added).toMatchObject({ status: 200 });
      expect(await change(p, "courses", "edit", { level: "it's hard" })).toMatchObject({
        level: "it's hard",
      });
      expect((await change(p, "courses", "archive_record")).deleted_at).toMatch(/^20/);
      expect((await change(p, "courses", "restore")).deleted_at).toBeNull();
      expect((await change(p, "teachers", "archive")).is_active).toBe(false);
    });
  }

  test("a library in a SQLite file", async () => {
    const p = await build("library", library, ["--write"], "SQLite");
    expect(names(p.me)).toEqual(["authors", "books", "branches", "loans", "members", "tags"]);
    expect(p.made.out).not.toContain("database user");
    expect(p.pages.members).not.toContain("never-show-this");
    expect(p.pages.books).toContain("Tove Lind");
    // A text column can't link to a number, although SQLite accepts the foreign key.
    expect(await p.file("resources/loans.ts")).toContain(
      'links: { book_id: "books", member_id: "members" }',
    );
    expect(await change(p, "books", "edit", { shelf: "C7" })).toMatchObject({ shelf: "C7" });
    expect((await change(p, "books", "archive_record")).deleted_at).toMatch(/^20/);
    expect((await change(p, "books", "restore")).deleted_at).toBeNull();
    expect((await change(p, "members", "archive")).active).toBe(false);
    expect(await p.file("README.md")).toContain("SQLite has none");
  });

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

describe("a new project is safe from the start", () => {
  test("nobody can change anything unless asked, agents are off and the address stays in .env", async () => {
    const p = await generate("quiet", shop);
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

  test("brings its own copy of the framework, without its tests", async () => {
    const made = await command(["new", "moved", "--sample", "--no-install"], { cwd: folder });
    expect(made).toMatchObject({ code: 0 });
    const { dependencies } = await Bun.file(join(folder, "moved/package.json")).json();
    // Found from the project, so that it also works on another computer.
    expect(dependencies.unchained).toMatch(/^\.\/vendor\/unchained-[\d.]+\.tgz$/);
    const packed = join(folder, "moved", dependencies.unchained);
    const { out } = await exec(["tar", "-tzf", packed], { cwd: folder });
    const inside = new Set(
      out
        .trim()
        .split("\n")
        .map((f) => f.split("/").slice(0, 2).join("/")),
    );
    expect([...inside].sort()).toEqual(["package/LICENSE", "package/package.json", "package/src"]);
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
  });
});
