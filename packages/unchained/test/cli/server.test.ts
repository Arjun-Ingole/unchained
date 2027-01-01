import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { SQL } from "bun";
import { command, database, stopAll, tempFolder } from "./project.ts";
import { shop } from "./schemas.ts";

const SERVER = process.env.TEST_POSTGRES_URL;

/** Passwords and rights only exist on a full Postgres server. */
describe.skipIf(!SERVER)("on a full server", () => {
  let folder = "";
  let db: Awaited<ReturnType<typeof database>>;
  let admin: SQL;
  const role = `unchained_reader_${crypto.randomUUID().slice(0, 8)}`;
  const as = (user: string, password: string) => {
    const url = new URL(db.url);
    url.username = user;
    url.password = password;
    return url.href;
  };
  const make = (name: string, url: string) =>
    command(["new", name, "--yes", "--no-install"], { cwd: folder, env: { DATABASE_URL: url } });

  beforeAll(async () => {
    folder = await tempFolder();
    db = await database(shop);
    admin = new SQL(db.url, { max: 1 });
    await admin.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD 'only-reading'`);
    await admin.unsafe(`GRANT SELECT ON customers, orders TO ${role}`);
  });
  afterAll(async () => {
    await admin.unsafe(`DROP OWNED BY ${role}`);
    await admin.unsafe(`DROP ROLE ${role}`);
    await admin.close();
    await stopAll();
    await rm(folder, { recursive: true, force: true });
  });

  test("a wrong password or database is explained", async () => {
    const wrong = await make("a", as(role, "not-the-password"));
    expect(wrong).toMatchObject({ code: 1 });
    expect(wrong.out).toContain("refused this user name or password");
    expect(wrong.out).not.toContain("not-the-password");
    const url = new URL(as(role, "only-reading"));
    url.pathname = "/not_there";
    expect((await make("a", url.href)).out).toContain("no database with this name");
  });

  test("a user with too many rights gets a warning, one that can only read doesn't", async () => {
    expect((await make("owner", db.url)).out).toContain("can do anything");
    const reader = await make("reader", as(role, "only-reading"));
    expect(reader).toMatchObject({ code: 0 });
    expect(reader.out).not.toContain("This database user can");
    await admin.unsafe(`GRANT UPDATE ON orders TO ${role}`);
    const writer = await make("writer", as(role, "only-reading"));
    expect(writer.out).toContain("can change data");
  });

  test("tables the user can't read are left out", async () => {
    const files = Bun.file(`${folder}/reader/app.ts`);
    expect(await files.text()).toContain("orders");
    expect(await files.text()).not.toContain("products");
  });
});
