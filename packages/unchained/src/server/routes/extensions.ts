import { z } from "zod";
import { route } from "../http.ts";

const Call = z.object({ input: z.unknown().optional(), reason: z.unknown().optional() });

/** Dashboards, and the server functions of custom pages. */
export const extensionRoutes = [
  route("GET", "/dashboards/:name", async ({ kernel, user, params }) =>
    kernel.dashboards.get(user, params.name as string),
  ),
  // Always POST: input may be private, and addresses end up in logs.
  route("POST", "/endpoints/:name", async ({ kernel, user, params, body }) =>
    kernel.endpoints.call(user, params.name as string, await body(Call)),
  ),
];
