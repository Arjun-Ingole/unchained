import { database, google, postgres, serve } from "unchained";
import { app } from "./app.ts";

/** Reads a setting. Without it the app doesn't start. */
function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}. See production.env.example.`);
  return value;
}

const { kernel, server, origin } = await serve(app(database(setting("DATABASE_URL"))), {
  system: postgres(setting("SYSTEM_DATABASE_URL")),
  secret: setting("UNCHAINED_SECRET"),
  auth: google({
    clientId: setting("GOOGLE_CLIENT_ID"),
    clientSecret: setting("GOOGLE_CLIENT_SECRET"),
    allowedDomains: [setting("COMPANY_DOMAIN")],
  }),
  origin: setting("ORIGIN"),
  port: Number(process.env.PORT ?? 3000),
  // Reachable from outside the container. Only the proxy should be able to connect.
  hostname: "0.0.0.0",
  // The one proxy in front says where a request came from. Use 0 if there is none.
  trustedProxies: 1,
});

// Someone has to let the others in. Once an admin changes this person in the app, this does nothing.
await kernel.store.people.upsert({
  email: setting("ADMIN_EMAIL"),
  name: "First admin",
  roles: ["admin"],
});

// Finishes what people are doing before it stops, so no change is left without an outcome.
process.once("SIGTERM", async () => {
  await server.stop();
  process.exit(0);
});
console.log(`Running at ${origin}`);
