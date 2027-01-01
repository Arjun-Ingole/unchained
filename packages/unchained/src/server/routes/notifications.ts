import { z } from "zod";
import { route } from "../http.ts";

const Read = z.union([
  z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) }),
  z.object({ all: z.literal(true) }),
]);

export const notificationRoutes = [
  route("GET", "/notifications", async ({ kernel, user }) => kernel.notifications(user)),
  route("POST", "/notifications/read", async ({ kernel, user, body }) => {
    const which = await body(Read);
    await kernel.store.notifications.markRead(user.id, "ids" in which ? which.ids : undefined);
    return { ok: true };
  }),
];
