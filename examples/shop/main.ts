import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve, service } from "unchained";
import { pglite } from "unchained/pglite";
import { people, shopApp } from "./app.ts";
import { startFakePayments } from "./fake-payments.ts";
import { fill } from "./sample-data.ts";

const data = process.env.DATA_DIR ?? join(import.meta.dir, ".data");
mkdirSync(data, { recursive: true });

// Stands in for your own database: use database(process.env.DATABASE_URL) instead.
const main = pglite(join(data, "shop"));
await fill(main);

// FAKE: answers like a payment provider, but no money moves. Use the real address and your key.
const payments = service({
  name: "The fake payment service",
  url: startFakePayments().url,
  headers: { Authorization: "Bearer made-up" },
  problem: (body) => body?.error,
});

const { kernel, origin } = await serve(shopApp(main, payments), {
  system: pglite(join(data, "system")),
  // Anyone on this computer can pick who to be. Real sign-in needs a secret of your own.
  auth: { mode: "dev" },
  secret: "development-only-secret-do-not-use-in-production",
  port: Number(process.env.PORT ?? 3000),
});
for (const person of people) await kernel.store.people.upsert(person);
console.log(`Shop is running at ${origin}`);
