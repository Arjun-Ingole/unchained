import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve, sqlite } from "unchained";
import { pglite } from "unchained/pglite";
import { moderationApp, people } from "./app.ts";
import { fill } from "./sample-data.ts";
import { suggest } from "./suggestions.ts";

const data = process.env.DATA_DIR ?? join(import.meta.dir, ".data");
mkdirSync(data, { recursive: true });

// The community's own database, which is a SQLite file. Yours exists already: leave out "create".
const main = sqlite(join(data, "community.db"), { create: true });
await fill(main);

const { kernel, origin } = await serve(moderationApp(main), {
  system: pglite(join(data, "system")),
  // Anyone on this computer can pick who to be. Real sign-in needs a secret of your own.
  auth: { mode: "dev" },
  secret: "development-only-secret-do-not-use-in-production",
  port: Number(process.env.PORT ?? 3000),
});
for (const person of people) await kernel.store.people.upsert(person);
await suggest(kernel, "tess@moderation.test");
console.log(`Moderation is running at ${origin}`);
