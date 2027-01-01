import { z } from "zod";
import { route } from "../http.ts";

const Note = z.object({ note: z.string().max(2000).optional() });

export const requestRoutes = [
  route("GET", "/requests", async ({ kernel, user }) => kernel.approvals.list(user)),
  route("GET", "/decided-requests", async ({ kernel, user, url }) =>
    kernel.approvals.decided(user, {
      after: url.searchParams.get("after") ?? undefined,
      mine: url.searchParams.get("mine") === "1",
    }),
  ),
  route("GET", "/requests/:id", async ({ kernel, user, params }) =>
    kernel.approvals.get(user, params.id as string),
  ),
  /** What a file would do, 100 rows at a time. */
  route("GET", "/requests/:id/rows", async ({ kernel, user, params, url }) =>
    kernel.approvals.importRows(
      user,
      params.id as string,
      Number(url.searchParams.get("offset")) || 0,
    ),
  ),
  // Not a GET, because each look is logged.
  route("POST", "/requests/:id/reveal", async ({ kernel, user, params }) =>
    kernel.approvals.reveal(user, params.id as string),
  ),
  route("POST", "/requests/:id/approve", async ({ kernel, user, params, body }) => {
    const { note } = await body(Note);
    const reply = await kernel.approvals.decide(user, params.id as string, true, note);
    return { ok: true, ...reply };
  }),
  route("POST", "/requests/:id/reject", async ({ kernel, user, params, body }) => {
    const { note } = await body(Note);
    await kernel.approvals.decide(user, params.id as string, false, note);
    return { ok: true };
  }),
];
