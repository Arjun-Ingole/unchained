import { expect, test } from "bun:test";
import { pglite } from "../src/db/pglite.ts";
import { type ColumnInfo, readSchema } from "../src/index.ts";
import { emptyDatabase } from "./empty-database.ts";

test("reads tables, columns, keys and links without an app definition", async () => {
  const db = pglite(await emptyDatabase());
  try {
    await db.write(async (tx) => {
      await tx.query("CREATE SCHEMA desk");
      await tx.query("CREATE TYPE state AS ENUM ('new', 'done')");
      await tx.query(`CREATE TABLE "Odd ""name" (b int, a text, note varchar(20),
        total numeric(12,2) GENERATED ALWAYS AS (b * 2) STORED, PRIMARY KEY (a, b))`);
      await tx.query(`CREATE TABLE desk.tickets (
        id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, state state NOT NULL DEFAULT 'new',
        seen timestamptz, x text, y int, FOREIGN KEY (x, y) REFERENCES "Odd ""name" (a, b),
        parent bigint REFERENCES desk.tickets)`);
      await tx.query("CREATE VIEW desk.open AS SELECT * FROM desk.tickets");
    });
    const [tickets, odd, ...rest] = await readSchema(db);
    expect(rest).toEqual([]);
    expect(tickets).toEqual({
      schema: "desk",
      name: "tickets",
      estimatedRows: null,
      primaryKey: ["id"],
      foreignKeys: [
        { columns: ["parent"], table: "tickets", references: ["id"] },
        { columns: ["x", "y"], table: 'public.Odd "name', references: ["a", "b"] },
      ],
      columns: [
        column("id", "bigint", "number", { hasDefault: true, generated: true, nullable: false }),
        column("state", "state", "enum", {
          ...{ hasDefault: true, nullable: false, options: ["new", "done"] },
        }),
        column("seen", "timestamp with time zone", "datetime", { scale: 6 }),
        column("x", "text", "text"),
        column("y", "integer", "number"),
        column("parent", "bigint", "number"),
      ],
    });
    expect(odd?.primaryKey).toEqual(["a", "b"]);
    expect(odd?.columns.at(-1)).toEqual(
      column("total", "numeric", "number", { generated: true, scale: 2 }),
    );
  } finally {
    await db.close();
  }
});

const column = (name: string, type: string, kind: ColumnInfo["kind"], rest: object = {}) => ({
  ...{ name, type, kind, nullable: true, hasDefault: false, generated: false },
  ...rest,
});
