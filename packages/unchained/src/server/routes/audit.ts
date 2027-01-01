import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import type { AuditFilter } from "../../store/audit.ts";
import { route } from "../http.ts";

/** Dates are whole days in UTC, and `to` includes its day. Timestamps are used as they are. */
const When = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const Filter = z.object({
  person: z.string().optional(),
  resource: z.string().optional(),
  record: z.string().optional(),
  kind: z.array(z.string()).optional(),
  from: When.optional(),
  to: When.optional(),
  before: z.coerce.number().int().positive().optional(),
});
const Export = z.object({ format: z.enum(["csv", "jsonl"]), reason: z.unknown().optional() });
const Kept = z.object({
  checkpoint: z.object({
    seq: z.number().int().positive(),
    hash: z.string(),
    at: z.string(),
    signature: z.string(),
  }),
});

/** Reads ?person=&resource=&record=&kind=&kind=&from=&to=&before= */
function filterOf(p: URLSearchParams): { filter: AuditFilter; before?: number } {
  const given = Object.fromEntries([...p].filter(([k, v]) => v && k !== "kind"));
  const kinds = p.getAll("kind").filter(Boolean);
  const q = Filter.safeParse({ ...given, ...(kinds.length ? { kind: kinds } : {}) });
  if (!q.success) throw new AppError("invalid", "One of the filters has the wrong format.");
  const { kind, from, to, before, ...rest } = q.data;
  const end = to && new Date(new Date(to).getTime() + (to.length === 10 ? 86_400_000 : 0));
  const filter = {
    ...rest,
    ...(kind ? { kinds: kind } : {}),
    ...(from ? { from: new Date(from).toISOString() } : {}),
    ...(end ? { to: end.toISOString() } : {}),
  };
  return { filter, ...(before ? { before } : {}) };
}

export const auditRoutes = [
  route("GET", "/audit", async ({ kernel, user, url }) => {
    const { filter, before } = filterOf(url.searchParams);
    return kernel.auditLog(user, { ...filter, ...(before ? { before } : {}) });
  }),
  route("GET", "/audit/options", async ({ kernel, user }) => kernel.auditOptions(user)),
  route("GET", "/audit/verify", async ({ kernel, user }) => kernel.verifyAudit(user), {
    limit: "expensive",
  }),
  /** Compares the log with a checkpoint the auditor downloaded earlier. */
  route(
    "POST",
    "/audit/verify",
    async ({ kernel, user, body }) => kernel.verifyAudit(user, (await body(Kept)).checkpoint),
    { limit: "expensive" },
  ),
  route("GET", "/audit/checkpoint", async ({ kernel, user }) => kernel.auditCheckpoint(user)),
  route(
    "POST",
    "/audit/export",
    async ({ kernel, user, url, body }) => {
      const options = await body(Export);
      const stream = await kernel.exportAudit(user, filterOf(url.searchParams).filter, options);
      const day = new Date().toISOString().slice(0, 10);
      const type = options.format === "csv" ? "text/csv; charset=utf-8" : "application/jsonl";
      return new Response(stream, {
        headers: {
          "Content-Type": type,
          "Content-Disposition": `attachment; filename="audit-${day}.${options.format}"`,
          "Cache-Control": "no-store",
        },
      });
    },
    { limit: "expensive" },
  ),
];
