import { z } from "zod";
import { type AggregateQuery, INTERVALS, MEASURES } from "../../core/aggregate.ts";
import { AppError } from "../../core/errors.ts";
import { parseFilters } from "../../core/filters.ts";
import type { ListQuery } from "../../core/records.ts";
import { route } from "../http.ts";

const CreateBody = z.object({ input: z.unknown(), reason: z.unknown() });
const ActBody = CreateBody.extend({ version: z.unknown() });
const BulkBody = CreateBody.extend({
  records: z.array(z.object({ id: z.string(), version: z.string() })),
});
const ExportBody = z.object({ format: z.enum(["csv", "json"]), reason: z.unknown() });

/** Reads what to show from the address: search, sort, dir, offset and filters. */
function listQuery(p: URLSearchParams): ListQuery {
  const sort = p.get("sort");
  return {
    search: p.get("search") ?? "",
    offset: Number(p.get("offset") ?? 0),
    filters: parseFilters(p),
    ...(sort ? { sort, dir: p.get("dir") === "desc" ? "desc" : "asc" } : {}),
  };
}

const AggregateOptions = z.object({
  measure: z.enum(MEASURES),
  column: z.string().optional(),
  groupBy: z.string().optional(),
  interval: z.enum(INTERVALS).optional(),
});
function aggregateQuery(p: URLSearchParams): AggregateQuery {
  const options = AggregateOptions.safeParse(
    Object.fromEntries(
      ["measure", "column", "groupBy", "interval"].flatMap((k) => {
        const value = p.get(k);
        return value ? [[k, value]] : [];
      }),
    ),
  );
  if (!options.success) throw new AppError("invalid", "Choose what to measure.");
  return { ...options.data, search: p.get("search") ?? "", filters: parseFilters(p) };
}

/* Only paths under /r/:resource/:id name a record, so a key like "export" can't hide a feature. */
export const recordRoutes = [
  route("GET", "/search", async ({ kernel, user, url }) =>
    kernel.search.all(user, url.searchParams.get("q") ?? ""),
  ),
  route("GET", "/count/:resource", async ({ kernel, user, params: p, url }) =>
    kernel.records.count(user, p.resource as string, listQuery(url.searchParams)),
  ),
  route("GET", "/aggregate/:resource", async ({ kernel, user, params: p, url }) =>
    kernel.records.aggregate(user, p.resource as string, aggregateQuery(url.searchParams)),
  ),
  route("GET", "/choices/:resource", async ({ kernel, user, params: p, url }) =>
    kernel.records.choices(user, p.resource as string, url.searchParams.get("search") ?? ""),
  ),
  route("POST", "/export/:resource", async ({ kernel, user, params: p, url, body }) => {
    const query = listQuery(url.searchParams);
    const file = await kernel.records.export(
      user,
      p.resource as string,
      query,
      await body(ExportBody),
    );
    return new Response(file.body, {
      headers: {
        "Content-Type": file.type,
        "Content-Disposition": `attachment; filename="${file.name}"`,
        "Cache-Control": "no-store",
      },
    });
  }),
  route("POST", "/bulk/:resource/:action", async ({ kernel, user, params: p, body }) =>
    kernel.actions.bulk(user, p.resource as string, p.action as string, await body(BulkBody)),
  ),
  route("GET", "/r/:resource", async ({ kernel, user, params: p, url }) =>
    kernel.records.list(user, p.resource as string, listQuery(url.searchParams)),
  ),
  route("POST", "/r/:resource", async ({ kernel, user, params: p, body }) =>
    kernel.actions.create(user, p.resource as string, await body(CreateBody)),
  ),
  route("GET", "/r/:resource/:id", async ({ kernel, user, params: p }) =>
    kernel.records.get(user, p.resource as string, p.id as string),
  ),
  route("GET", "/r/:resource/:id/history", async ({ kernel, user, params: p }) =>
    kernel.records.history(user, p.resource as string, p.id as string),
  ),
  route("GET", "/r/:resource/:id/related", async ({ kernel, user, params: p }) =>
    kernel.records.related(user, p.resource as string, p.id as string),
  ),
  route("POST", "/r/:resource/:id/:action", async ({ kernel, user, params: p, body }) =>
    kernel.actions.run(
      user,
      p.resource as string,
      p.id as string,
      p.action as string,
      await body(ActBody),
    ),
  ),
];
