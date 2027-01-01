import { z } from "zod";
import { notFound } from "../../core/errors.ts";
import { route } from "../http.ts";

const AgentBody = z.object({
  name: z.string().trim().min(1).max(80),
  resources: z.array(z.string()).min(1, "Choose at least one resource"),
  canPropose: z.boolean(),
  days: z.number().int().min(1).max(90),
});

export const agentRoutes = [
  route("GET", "/agents", async ({ kernel, user }) => kernel.store.agents.ownedBy(user)),
  route("POST", "/agents", async ({ kernel, user, body }) =>
    kernel.createAgent(user, await body(AgentBody)),
  ),
  route("DELETE", "/agents/:id", async ({ kernel, user, params }) => {
    if (!(await kernel.store.agents.revoke(user, params.id as string))) throw notFound();
    return { ok: true };
  }),
];
