import { z } from "zod";
import { route } from "../http.ts";

const Settled = z.object({ done: z.boolean(), reason: z.unknown() });

/** Calls to other services that nobody knows the outcome of. */
export const callRoutes = [
  route("GET", "/calls", async ({ kernel, user }) => kernel.unsettled.list(user)),
  route("POST", "/calls/:id/retry", async ({ kernel, user, params }) => {
    const reply = await kernel.unsettled.retry(user, params.id as string);
    return { ok: true, ...reply };
  }),
  route("POST", "/calls/:id/settle", async ({ kernel, user, params, body }) => {
    await kernel.unsettled.settle(user, params.id as string, await body(Settled));
    return { ok: true };
  }),
];
