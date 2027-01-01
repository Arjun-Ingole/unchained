import { z } from "zod";
import { MAX_IMPORT, MODES } from "../../core/import-rules.ts";
import { route } from "../http.ts";

const MAX_COLUMNS = 200;
const Name = z.string().max(200);
const File = z.object({
  mode: z.enum(MODES),
  key: Name.nullable(),
  columns: z.array(Name).min(1).max(MAX_COLUMNS),
  rows: z
    .array(
      z.object({
        row: z.int().min(1),
        values: z.array(z.string().nullable()).max(MAX_COLUMNS),
        version: z.string().nullish(),
      }),
    )
    // One more, so that the kernel gets to explain the limit.
    .max(MAX_IMPORT + 1),
});
const Body = z.object({ file: File, reason: z.unknown(), source: z.string().optional() });

/** Adding and changing records from a file, which the browser has read and sends as rows. */
export const importRoutes = [
  route("POST", "/import/:resource/check", async ({ kernel, user, params, body }) =>
    kernel.imports.check(user, params.resource as string, await body(File)),
  ),
  route(
    "POST",
    "/import/:resource",
    async ({ kernel, user, params, body }) => {
      const { source, ...rest } = await body(Body);
      return kernel.imports.run(user, params.resource as string, {
        ...rest,
        ...(source ? { source } : {}),
      });
    },
    { large: true },
  ),
];
