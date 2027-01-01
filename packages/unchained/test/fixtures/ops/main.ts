import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { google, serve } from "unchained";
import { pglite } from "unchained/pglite";
import { opsApp, people } from "./app.ts";
import { seed } from "./seed.ts";

// Without a Google client, anyone on this computer can pick who to be.
const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
const auth =
  clientId && clientSecret ? google({ clientId, clientSecret }) : ({ mode: "dev" } as const);
const secret =
  process.env.UNCHAINED_SECRET ??
  (auth.mode === "dev" ? "development-only-secret-do-not-use-in-production" : undefined);
if (!secret) {
  throw new Error("Set UNCHAINED_SECRET to a random value, for example from: openssl rand -hex 32");
}

const data = process.env.DATA_DIR ?? join(import.meta.dir, ".data");
mkdirSync(data, { recursive: true });

// Two separate databases: the company's own, and the one Unchained keeps its records in.
const company = pglite(join(data, "company"));
const system = pglite(join(data, "system"));
await seed(company);

const { kernel, origin } = await serve(opsApp(company), {
  system,
  secret,
  auth,
  port: Number(process.env.PORT ?? 3000),
});
for (const person of people) await kernel.store.people.upsert(person);
console.log(`Acme Ops is running at ${origin}`);
