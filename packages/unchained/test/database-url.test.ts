import { expect, test } from "bun:test";
import { sqlitePath } from "../src/db/database.ts";
import { database } from "../src/index.ts";

test("an address picks the kind of database", async () => {
  for (const [url, name] of [
    ["postgres://user@localhost/x", "postgres"],
    ["postgresql://user@localhost/x", "postgres"],
    ["mysql://user@localhost/x", "mysql"],
    ["mariadb://user@localhost/x", "mysql"],
    ["sqlite::memory:", "sqlite"],
    ["sqlite://:memory:", "sqlite"],
  ]) {
    const db = database(url as string);
    expect(db.dialect.name).toBe(name as typeof db.dialect.name);
    await db.close();
  }
});

test("special characters in the path of a file can be codes, as in any address", () => {
  expect(sqlitePath("sqlite:/my files/a%23b%25.db")).toBe("/my files/a#b%.db");
  expect(sqlitePath("sqlite:100%.db")).toBe("100%.db");
});

test("an address it doesn't know is refused without repeating it", () => {
  for (const url of ["mongodb://me:secret@host/x", "sqlserver://me:secret@host", "secret"]) {
    expect(() => database(url)).toThrow("starts with postgres://");
    expect(() => database(url)).not.toThrow("secret");
  }
  expect(() => database("sqlite:/nowhere/at/all.db")).toThrow("There is no database");
});
