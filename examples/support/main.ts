import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "unchained";
import { pglite } from "unchained/pglite";
import { people, supportApp } from "./app.ts";
import { fill } from "./sample-data.ts";

const data = process.env.DATA_DIR ?? join(import.meta.dir, ".data");
mkdirSync(data, { recursive: true });

// Stands in for your own database: use database(process.env.DATABASE_URL) instead.
const main = pglite(join(data, "product"));
await fill(main);

const { kernel, origin } = await serve(supportApp(main), {
  system: pglite(join(data, "system")),
  // Anyone on this computer can pick who to be. Real sign-in needs a secret of your own.
  auth: { mode: "dev" },
  secret: "development-only-secret-do-not-use-in-production",
  port: Number(process.env.PORT ?? 3000),
});
for (const person of people) await kernel.store.people.upsert(person);
console.log(`Support is running at ${origin}`);
