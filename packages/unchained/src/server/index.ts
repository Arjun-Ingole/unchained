import type { Anchor } from "../core/anchor.ts";
import type { AppDef } from "../core/define.ts";
import { Kernel } from "../core/kernel.ts";
import type { Db } from "../db/types.ts";
import { type Auth, checkAuth, checkSecret, google } from "./auth/config.ts";
import { createHandler, type HandlerOptions } from "./handler.ts";
import { MAX_LARGE_BODY } from "./http.ts";
import { buildUi } from "./ui-build.ts";

export { type Auth, createHandler, google };

export interface ServeOptions
  extends Pick<HandlerOptions, "auth" | "session" | "limits" | "trustedProxies"> {
  /** Where Unchained keeps its own data: users, agents, requests and the audit log. */
  system: Db;
  /** Signs the audit log. At least 32 characters. Keep it outside the database. */
  secret: string;
  /** Keeps checkpoints of the audit log elsewhere, so a cut-off end is noticed. */
  anchor?: Anchor;
  port?: number;
  hostname?: string;
  /** Public address, e.g. https://tools.example.com. Other hosts and origins are refused. */
  origin?: string;
}

export async function serve(def: AppDef, options: ServeOptions) {
  const port = options.port ?? 3000;
  const hostname = options.hostname ?? "127.0.0.1";
  const origin = options.origin ?? `http://localhost:${port}`;
  checkAuth(options.auth, new URL(origin), hostname);
  checkSecret(options.auth, options.secret);
  // Starts with the kernel, because it is what checks the definition.
  const kernel = await Kernel.create(def, options);
  const assets = await buildUi(kernel.pages.files);
  const handler = createHandler(kernel, { ...options, origin, assets });
  const server = Bun.serve({
    port,
    hostname,
    fetch: (req, self) => handler(req, self.requestIP(req)?.address),
    maxRequestBodySize: MAX_LARGE_BODY,
    // Bulk actions and exports on a distant database can take longer than Bun's 10 seconds.
    idleTimeout: 120,
  });
  kernel.start(origin);
  return { kernel, server, origin };
}
