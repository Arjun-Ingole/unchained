import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { SQL } from "bun";
import { SERVERS } from "../servers.ts";
import { command, database, stopAll, tempFolder } from "./project.ts";
import { school, shop } from "./schemas.ts";

/** Passwords and rights only exist on a full Postgres server. */
describe.skipIf(!SERVERS.Postgres)("on a full server", () => {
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
    await admin?.unsafe(`DROP OWNED BY ${role}`);
    await admin?.unsafe(`DROP ROLE ${role}`);
    await admin?.close();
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

for (const kind of ["MySQL", "MariaDB"] as const) {
  describe.skipIf(!SERVERS[kind])(`on ${kind}`, () => {
    test("what is wrong is explained, and only what the user can read is used", async () => {
      const folder = await tempFolder();
      const db = await database(school, kind);
      const admin = new SQL(db.url, { max: 1 });
      const user = `reader_${crypto.randomUUID().slice(0, 8)}`;
      const at = (change: Partial<URL>) => {
        const url = Object.assign(new URL(db.url), { username: user, password: "only-reading" });
        return Object.assign(url, { search: "?sslmode=prefer", ...change }).href;
      };
      const make = (name: string, url: string) =>
        command(["new", name, "--yes", "--no-install"], {
          cwd: folder,
          env: { DATABASE_URL: url },
        });
      try {
        await admin.unsafe(`CREATE USER ${user} IDENTIFIED BY 'only-reading'`);
        await admin.unsafe(`GRANT SELECT ON teachers TO ${user}`);
        const wrong = await make("a", at({ password: "not-the-password" }));
        expect(wrong).toMatchObject({ code: 1 });
        expect(wrong.out).toContain("refused this user name or password");
        expect(wrong.out).not.toContain("not-the-password");
        expect((await make("a", at({ pathname: "/not_there" }))).out).toContain(
          "isn't allowed to open this database",
        );
        const missing = Object.assign(new URL(db.url), { pathname: "/not_there" }).href;
        expect((await make("a", missing)).out).toContain("no database with this name");
        const reader = await make("reader", at({}));
        expect(reader).toMatchObject({ code: 0 });
        expect(reader.out).not.toContain("This database user can");
        const app = await Bun.file(`${folder}/reader/app.ts`).text();
        expect(app).toContain("teachers");
        expect(app).not.toContain("courses");
        await admin.unsafe(`GRANT UPDATE ON teachers TO ${user}`);
        expect((await make("writer", at({}))).out).toContain("can change data");
      } finally {
        await admin.unsafe(`DROP USER IF EXISTS ${user}`);
        await admin.close();
        await stopAll();
        await rm(folder, { recursive: true, force: true });
      }
    });
  });
}

describe.skipIf(!SERVERS.MySQL)("on MySQL", () => {
  test("a password that needs encryption is explained", async () => {
    const folder = await tempFolder();
    const db = await database(school, "MySQL");
    const admin = new SQL(db.url, { max: 1 });
    const user = `secure_${crypto.randomUUID().slice(0, 8)}`;
    await admin.unsafe(`CREATE USER ${user} IDENTIFIED BY 'made-up'`);
    try {
      const url = Object.assign(new URL(db.url), { username: user, password: "made-up" });
      url.searchParams.delete("sslmode");
      const args = ["new", "a", "--yes", "--no-install"];
      const ran = await command(args, { cwd: folder, env: { DATABASE_URL: url.href } });
      expect(ran.out).toContain("only takes this password over an encrypted connection");
    } finally {
      await admin.unsafe(`DROP USER ${user}`);
      await admin.close();
      await stopAll();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
