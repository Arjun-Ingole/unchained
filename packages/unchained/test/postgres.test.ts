import { expect, test } from "bun:test";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { postgres } from "../src/db/postgres/connect.ts";
import { emptyDatabase } from "./empty-database.ts";
import { setup } from "./setup.ts";

test("works through Bun's Postgres client over the wire protocol", async () => {
  const server = new PGLiteSocketServer({
    db: await emptyDatabase(),
    port: 54329,
    host: "127.0.0.1",
  });
  await server.start();
  const db = postgres("postgres://postgres:postgres@127.0.0.1:54329/postgres?sslmode=disable", {
    max: 1,
  });
  try {
    const t = await setup(undefined, db);
    const v = await t.kernel.records.get(t.priya, "vendors", "1");
    expect(v.values).toMatchObject({
      id: "1",
      name: "Northwind Paper",
      bank_account: "TEST-40210",
    });
    await t.kernel.actions.run(t.priya, "vendors", "1", "edit", {
      input: { country: null, name: "Northwind Paper Co" },
      reason: "Name corrected from their contract",
      version: v.version,
    });
    const after = await t.kernel.records.get(t.priya, "vendors", "1");
    expect(after.values).toMatchObject({ name: "Northwind Paper Co", country: null });
    await expect(t.kernel.records.get(t.priya, "vendors", "abc")).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(db.read((tx) => tx.query("DELETE FROM vendors"))).rejects.toThrow(/read-only/);
  } finally {
    await db.close();
    await server.stop();
  }
}, 30_000);
