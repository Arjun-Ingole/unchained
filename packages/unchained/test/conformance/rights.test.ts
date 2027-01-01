import { expect, test } from "bun:test";
import { database } from "../../src/index.ts";
import { app } from "./app.ts";
import { everyDatabase } from "./databases.ts";

/** Keep these the same as the ones in docs/databases.md. */
const GRANTS = {
  postgres: (user: string) => [
    `CREATE ROLE ${user} LOGIN PASSWORD 'made-up'`,
    `GRANT USAGE ON SCHEMA public TO ${user}`,
    `GRANT SELECT, INSERT, UPDATE ON parcels, depots TO ${user}`,
  ],
  mysql: (user: string) => [
    `CREATE USER ${user} IDENTIFIED BY 'made-up'`,
    `GRANT SELECT, INSERT, UPDATE ON parcels TO ${user}`,
    `GRANT SELECT, INSERT, UPDATE ON depots TO ${user}`,
  ],
};

everyDatabase(
  (target) => {
    test("the documented rights are enough, and don't allow anything else", async () => {
      const user = `limited_${crypto.randomUUID().slice(0, 8)}`;
      const isPostgres = target.tables === "postgres";
      for (const sql of GRANTS[isPostgres ? "postgres" : "mysql"](user)) {
        await target.db.write((tx) => tx.query(sql));
      }
      const url = new URL(target.url);
      url.username = user;
      url.password = "made-up";
      if (!isPostgres) url.searchParams.set("sslmode", "prefer");
      const db = database(url.href);
      try {
        const t = await app(db, (def) => ({ ...def, endpoints: {} }));
        const id = await t.create(t.manager, "parcels", { label: "Limited" });
        await t.run(t.manager, id, "edit", { note: "changed" });
        expect((await t.values(id)).note).toBe("changed");
        for (const sql of [
          "DELETE FROM parcels",
          "DROP TABLE parcels",
          "ALTER TABLE parcels DROP note",
        ]) {
          await expect(db.write((tx) => tx.query(sql))).rejects.toThrow();
        }
        expect((await t.values(id)).note).toBe("changed");
        await t.system.close();
      } finally {
        await db.close();
        if (isPostgres) await target.db.write((tx) => tx.query(`DROP OWNED BY ${user}`));
        await target.db.write((tx) => tx.query(`DROP ${isPostgres ? "ROLE" : "USER"} ${user}`));
      }
    });
  },
  ["Postgres", "MySQL", "MariaDB"],
);
