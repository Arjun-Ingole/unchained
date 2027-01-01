import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseAddress, redact } from "../../src/cli/address.ts";
import { clean, Problem } from "../../src/cli/terminal.ts";
import { sqlitePath } from "../../src/db/database.ts";
import {
  CLI,
  command,
  database,
  exec,
  linkPackages,
  stopAll,
  tempFolder,
  typecheck,
  unusedPort,
} from "./project.ts";
import { legacy, library, saas, shop } from "./schemas.ts";

const folder = await tempFolder();
afterAll(stopAll);
afterAll(() => rm(folder, { recursive: true, force: true }));
const exists = (path: string) => Bun.file(join(folder, path)).exists();

describe("the address of a database", () => {
  test("is shown without user or password, and never repeated in an error", () => {
    const a = parseAddress("postgres://me:hunter2%40@db.example.com:5433/shop?sslmode=require");
    expect(a.shown).toBe("shop on db.example.com");
    expect(redact("x hunter2%40 y hunter2@ z", a)).toBe("x ••• y ••• z");
    for (const wrong of [
      "hunter2",
      "mongodb://me:hunter2@x/y",
      "mysql://me:hunter2@x",
      "postgres://",
      "postgres://me:hunter2#@x/y",
    ]) {
      let message = "";
      try {
        parseAddress(wrong);
      } catch (e) {
        expect(e).toBeInstanceOf(Problem);
        message = `${e} ${JSON.stringify(e)}`;
      }
      expect(message).toContain("address");
      expect(message).not.toContain("hunter2");
    }
  });

  test("of a file is found from any folder, and keeps its name", () => {
    const a = parseAddress("sqlite:data/shop.db");
    expect(a).toMatchObject({ shown: "shop.db", live: null });
    expect(sqlitePath(a.url)).toBe(join(process.cwd(), "data/shop.db"));
  });

  test("can't put anything else into .env", async () => {
    /** What a program reads back after the address went through a file. */
    const through = async (url: string) => {
      await writeFile(join(folder, ".env"), `DATABASE_URL=${url}\n`);
      const back = await exec([process.execPath, "-e", "console.log(process.env.DATABASE_URL)"], {
        cwd: folder,
      });
      await rm(join(folder, ".env"));
      return back.out.trim();
    };
    const odd = "/a$HOME/`x` '\"\\b#c%20\u2028é/100%.db";
    const file = parseAddress(`sqlite:${odd.replaceAll("%", "%25")}`).url;
    expect(sqlitePath(await through(file))).toBe(odd);
    const tricky = "postgres://me:a$HOME`x`'\"\\b@127.0.0.1/d b";
    const { url } = parseAddress(tricky);
    expect(await through(url)).toBe(url);
    expect(decodeURIComponent(new URL(url).password)).toBe("a$HOME`x`'\"\\b");
    expect(() => parseAddress("postgres://a:b@c/d\nUNCHAINED_SECRET=x")).not.toThrow();
    expect(parseAddress("postgres://a:b@c/d\nUNCHAINED_SECRET=x").url).not.toContain("\n");
  });

  test("gets a warning when others may depend on it", () => {
    expect(parseAddress("postgres://a:b@localhost/prod").live).toBeNull();
    expect(parseAddress("postgres://a:b@db.prod.example.com/x").live).toContain("production");
    expect(parseAddress("postgres://a:b@example.com/shop_production").live).toContain("production");
    expect(parseAddress("postgres://a:b@example.com/products").live).not.toContain("production");
  });
});

test("text from a database can't control the terminal", () => {
  expect(clean("a\x1b[2Jb\nc\u202ed\u200be")).toBe("a\uFFFD[2Jb\uFFFDc\uFFFDd\uFFFDe");
});

describe("says what is wrong, and leaves nothing behind", () => {
  afterEach(stopAll);
  const fails = async (name: string, options: { url?: string; args?: string[] }) => {
    const ran = await command(["new", name, "--yes", "--no-install", ...(options.args ?? [])], {
      cwd: folder,
      env: options.url ? { DATABASE_URL: options.url } : {},
    });
    expect(ran.code).toBe(1);
    expect(ran.out).not.toContain("secret-password");
    expect(ran.out).not.toMatch(/\n {4,}at /);
    expect(await exists(`${name}/package.json`)).toBe(false);
    return ran.out;
  };

  test("when the address is missing, wrong or typed into the command", async () => {
    expect(await fails("a", {})).toContain("DATABASE_URL");
    expect(await fails("a", { url: "secret-password" })).toContain("doesn't look like");
    const typed = { args: ["--url=postgres://me:secret-password@x/y"] };
    expect(await fails("a", typed)).toContain("your shell keeps it");
    expect(await fails("a", { args: ["--tabels", "x"] })).toContain("--tabels");
  });

  test("when nobody answers, or the name doesn't exist", async () => {
    const at = (host: string) => `postgres://me:secret-password@${host}/shop`;
    const port = await unusedPort();
    expect(await fails("b", { url: at(`127.0.0.1:${port}`) })).toContain(
      `Nothing answers at 127.0.0.1, port ${port}`,
    );
    expect(await fails("b", { url: at("nowhere.invalid") })).toContain(
      "no server called nowhere.invalid",
    );
  });

  test("when there is nothing to show", async () => {
    const empty = await database("SELECT 1");
    expect(await fails("c", { url: empty.url })).toContain("no tables here");
    const keyless = await database(
      "CREATE TABLE log (what text); CREATE TABLE ab (a int, b int, PRIMARY KEY (a, b))",
    );
    const out = await fails("c", { url: keyless.url });
    expect(out).toContain("None of these tables can be used yet");
    expect(out).toContain("log: it has no primary key");
  });

  test("when a SQLite file isn't there, isn't one or is empty", async () => {
    expect(await fails("e", { url: "sqlite:nothing.db" })).toContain("There is no file at");
    expect(await exists("nothing.db")).toBe(false);
    await writeFile(join(folder, "notes.txt"), "secret-password ".repeat(100));
    expect(await fails("e", { url: "sqlite:notes.txt" })).toContain("isn't a SQLite database");
    await writeFile(join(folder, "empty.db"), "");
    expect(await fails("e", { url: "sqlite:empty.db" })).toContain("no tables in this file");
    const db = await database(library, "SQLite");
    expect(await fails("e", { url: db.url, args: ["--schema", "x"] })).toContain("Only Postgres");
  });

  test("when a table or schema isn't what was meant", async () => {
    const db = await database(`${saas}; CREATE TABLE subscriptions (id int PRIMARY KEY)`);
    const named = async (...args: string[]) => {
      const out = await fails("d", { url: db.url, args });
      await db.reset();
      return out;
    };
    expect(await named("--tables", "Organisation")).toContain("Did you mean: Organization");
    expect(await named("--schema", "nope")).toContain("billing, public");
  });
});

describe("never overwrites", () => {
  test("a folder with something in it", async () => {
    const mine = join(folder, "mine");
    await Bun.write(join(mine, "app.ts"), "mine");
    const ran = await command(["new", "mine", "--sample", "--no-install"], { cwd: folder });
    expect(ran).toMatchObject({ code: 1 });
    expect(ran.out).toContain("already has files in it");
    expect(await readFile(join(mine, "app.ts"), "utf8")).toBe("mine");
    expect(await exists("mine/main.ts")).toBe(false);
  });
});

describe("add", () => {
  let db: Awaited<ReturnType<typeof database>>;
  const project = join(folder, "grow");
  const add = async (...args: string[]) => {
    await db.reset();
    return command(["add", ...args], { cwd: project });
  };
  beforeAll(async () => {
    db = await database(shop);
    const env = { DATABASE_URL: db.url };
    const args = ["new", "grow", "--yes", "--no-install", "--tables", "customers"];
    expect(await command(args, { cwd: folder, env })).toMatchObject({ code: 0 });
    await linkPackages(project);
  });
  afterAll(stopAll);

  test("writes a new file that links to what is there, and touches nothing else", async () => {
    const files = ["app.ts", "main.ts", "resources/customers.ts"];
    await writeFile(
      join(project, "app.ts"),
      `${await readFile(join(project, "app.ts"), "utf8")}// Mine\n`,
    );
    const before = await Promise.all(files.map((f) => readFile(join(project, f), "utf8")));
    const ran = await add("orders");
    expect(ran).toMatchObject({ code: 0 });
    expect(ran.out).toContain('import { orders } from "./resources/orders.ts";');
    expect(await readFile(join(project, "resources/orders.ts"), "utf8")).toContain(
      'links: { customer_id: "customers" }',
    );
    expect(await Promise.all(files.map((f) => readFile(join(project, f), "utf8")))).toEqual(before);
    expect(await typecheck(project)).toEqual({ code: 0, out: "" });
  });

  test("refuses a table that is there, one that isn't, and a file in the way", async () => {
    expect((await add("customers")).out).toContain("already in this project");
    expect((await add("nothing")).out).toContain("no table called nothing");
    await symlink("/nowhere", join(project, "resources/products.ts"));
    const blocked = await add("products");
    expect(blocked.out).toContain("already exists. It was left as it is");
    expect(blocked.code).toBe(1);
  });

  test("only works in a project", async () => {
    const ran = await command(["add", "orders"], { cwd: folder });
    expect(ran.out).toContain("isn't a project");
  });
});

describe("asking", () => {
  afterEach(stopAll);
  /** Runs the command in a real terminal and types these answers, each once its question shows. */
  async function converse(args: string[], answers: [question: string, typed: string][]) {
    let screen = "";
    const waiting = [...answers];
    let from = 0;
    const child = Bun.spawn([process.execPath, CLI, ...args], {
      cwd: folder,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TERM: "xterm" },
      terminal: {
        cols: 100,
        rows: 30,
        data(terminal, bytes) {
          screen += new TextDecoder().decode(bytes);
          const next = waiting[0];
          const at = next ? screen.indexOf(next[0], from) : -1;
          if (!next || at < 0) return;
          waiting.shift();
          from = screen.length;
          terminal.write(next[1]);
        },
      },
    });
    const code = await child.exited;
    return { code, screen };
  }

  test("takes the address without showing it, lets you choose tables and defaults to read-only", async () => {
    const db = await database(shop);
    const { code, screen } = await converse(
      ["new", "asked", "--no-install"],
      [
        ["Database address", `${db.url}\r`],
        // Searches for one table, unticks it, and goes on.
        ["Which tables?", "produ \r"],
        ["Let some people add", "\r"],
      ],
    );
    expect(code).toBe(0);
    expect(screen).not.toContain("secret-password");
    expect(screen).not.toContain("postgres://");
    expect(await exists("asked/resources/orders.ts")).toBe(true);
    expect(await exists("asked/resources/products.ts")).toBe(false);
    expect(await readFile(join(folder, "asked/resources/orders.ts"), "utf8")).not.toContain(
      "edit:",
    );
    expect(await readFile(join(folder, "asked/.env"), "utf8")).toContain(db.url);
  });

  test("uses made-up data for an empty answer, and stops cleanly on Ctrl+C", async () => {
    const sample = await converse(
      ["new", "--no-install"],
      [
        ["Folder", "\x15played\r"],
        ["Database address", "\r"],
      ],
    );
    expect(sample.code).toBe(0);
    expect(await exists("played/sample.ts")).toBe(true);
    const stopped = await converse(["new", "stopped"], [["Database address", "\x03"]]);
    expect(stopped.code).toBe(1);
    expect(stopped.screen).toContain("Nothing was created");
    expect(await exists("stopped/package.json")).toBe(false);
  });
});

test("the address can be piped in, and only what is readable is offered", async () => {
  const db = await database(legacy);
  const args = ["new", "piped", "--url-stdin", "--no-install", "--tables", "class"];
  const ran = await command(args, { cwd: folder, input: `${db.url}\n` });
  expect(ran).toMatchObject({ code: 0 });
  expect(await exists("piped/resources/class-table.ts")).toBe(true);
});
