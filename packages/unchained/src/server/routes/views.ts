import { z } from "zod";
import { route } from "../http.ts";

const Content = z.object({
  name: z.string(),
  shared: z.boolean(),
  query: z.string(),
  columns: z.array(z.string()).max(500).nullable(),
});
const Changes = z.object({
  name: Content.shape.name.exactOptional(),
  shared: Content.shape.shared.exactOptional(),
  query: Content.shape.query.exactOptional(),
  columns: Content.shape.columns.exactOptional(),
});
const New = Content.extend({ resource: z.string() });
const Arrange = z.object({
  resource: z.string(),
  order: z.array(z.string()).max(1000),
  first: z.string().nullable(),
});

export const viewRoutes = [
  route("GET", "/views", async ({ kernel, user }) => kernel.views.list(user)),
  route("POST", "/views", async ({ kernel, user, body }) => {
    const { resource, ...content } = await body(New);
    return kernel.views.create(user, resource, content);
  }),
  route("POST", "/arrange-views", async ({ kernel, user, body }) => {
    const { resource, order, first } = await body(Arrange);
    await kernel.views.arrange(user, resource, order, first);
    return { ok: true };
  }),
  route("PATCH", "/views/:id", async ({ kernel, user, params, body }) => {
    await kernel.views.update(user, params.id as string, await body(Changes));
    return { ok: true };
  }),
  route("DELETE", "/views/:id", async ({ kernel, user, params }) => {
    await kernel.views.remove(user, params.id as string);
    return { ok: true };
  }),
];
