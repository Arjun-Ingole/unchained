import { expect, test } from "bun:test";
import { DatabaseError } from "../../src/db/errors.ts";
import { add, everyDatabase } from "./databases.ts";

const SECRET = "hunter2-hunter2";

/** A trigger that puts what someone entered in its message, as many companies have. */
const TRIGGERS = {
  postgres: [
    `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
       IF NEW.region = 'plain' THEN RAISE EXCEPTION 'refused %', NEW.name; END IF;
       RAISE EXCEPTION E'refused\n    at %', NEW.name USING ERRCODE = '42501'; END $$`,
    "CREATE TRIGGER refuse BEFORE UPDATE ON depots FOR EACH ROW EXECUTE FUNCTION refuse()",
  ],
  mysql: [
    `CREATE TRIGGER refuse BEFORE UPDATE ON depots FOR EACH ROW BEGIN
       SET @m = CONCAT('refused\n    at ', NEW.name);
       SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = @m; END`,
  ],
  sqlite: [
    `CREATE TRIGGER refuse BEFORE UPDATE ON depots BEGIN
       SELECT RAISE(ABORT, 'refused ' || NEW.name); END`,
  ],
};

everyDatabase((target) => {
  const failing = (sql: string, params: unknown[] = []) =>
    target.db
      .write((tx) => {
        let n = 0;
        return tx.query(
          sql.replaceAll("?", () => tx.dialect.placeholder(++n)),
          params,
        );
      })
      .catch((e) => e);

  /** Everything a log could write about an error. */
  const logged = (e: Error) => [e.message, e.stack, Bun.inspect(e), JSON.stringify(e)].join("\n");

  test("no part of an error holds a value, also not the text of a trigger", async () => {
    await add(target.db, "depots", [
      { code: SECRET, name: "a", region: "plain" },
      { code: "other", name: "b", region: "coded" },
    ]);
    await target.db.write(async (tx) => {
      for (const sql of TRIGGERS[target.tables]) await tx.query(sql);
    });
    const number = target.tables === "postgres" ? "CAST(CAST(? AS text) AS integer)" : "?";
    const errors = [
      await failing("INSERT INTO depots (code, name, region) VALUES (?, 'x', 'x')", [SECRET]),
      await failing("UPDATE depots SET name = ? WHERE region = 'plain'", [SECRET]),
      await failing("UPDATE depots SET name = ? WHERE region = 'coded'", [SECRET]),
      // SQLite has no rule against text in a number column.
      ...(target.tables === "sqlite"
        ? []
        : [await failing(`INSERT INTO parcels (label, pieces) VALUES ('x', ${number})`, [SECRET])]),
    ];
    for (const e of errors) {
      expect(e).toBeInstanceOf(DatabaseError);
      expect(logged(e)).not.toContain(SECRET);
      expect(logged(e)).not.toContain("refused\n");
    }
  });

  test("text that only looks like the server's own is hidden too", async () => {
    const attempts = {
      // The server's own words, for a statement that a trigger made out of a value.
      postgres: [
        `CREATE FUNCTION runs() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
           EXECUTE 'SELECT ' || quote_ident(NEW.label); RETURN NEW; END $$`,
        "CREATE TRIGGER runs BEFORE INSERT ON parcels FOR EACH ROW EXECUTE FUNCTION runs()",
      ],
      // Any text can come with the number of an error that is usually harmless.
      mysql: [
        `CREATE TRIGGER runs BEFORE INSERT ON parcels FOR EACH ROW BEGIN
           SET @m = CONCAT('No right for ', NEW.label);
           IF NEW.region = 'plain' THEN
             SIGNAL SQLSTATE '42000' SET MYSQL_ERRNO = 1142, MESSAGE_TEXT = @m; END IF;
           SET @m = CONCAT('Table ''', NEW.label, ''' doesn''t exist');
           SIGNAL SQLSTATE '42S02' SET MYSQL_ERRNO = 1146, MESSAGE_TEXT = @m; END`,
      ],
      // A function that says which of its arguments it didn't like.
      sqlite: [
        `CREATE TRIGGER runs BEFORE INSERT ON parcels BEGIN
           SELECT json_extract('{}', NEW.label); END`,
      ],
    }[target.tables];
    await target.db.write(async (tx) => {
      for (const sql of attempts) await tx.query(sql);
    });
    for (const region of ["plain", "other"]) {
      const insert = `INSERT INTO parcels (label, region) VALUES (?, '${region}')`;
      const e = await failing(insert, [SECRET]);
      expect(e).toBeInstanceOf(DatabaseError);
      expect(logged(e)).not.toContain(SECRET);
    }
  });

  test("an error says what is wrong with the statement, and where it came from", async () => {
    for (const [sql, word] of [
      ["SELECT nowhere FROM depots", "nowhere"],
      ["SELECT 1 FROM nowhere", "nowhere"],
      ["SELEKT 1", "SELEKT"],
      ["SELECT 1 FROM depots WHERE 'it''s' = '' ORDER BY )", ")"],
      ["SELECT nofunction(1)", "nofunction"],
    ] as const) {
      const e = (await failing(sql)) as DatabaseError;
      expect(e.message).toContain(word);
      expect(e.stack).toMatch(/\n\s+at /);
    }
  });
});
