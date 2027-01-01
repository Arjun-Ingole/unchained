import {
  keepPreviousData,
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import type { AggregateQuery } from "../../core/aggregate.ts";
import type { Reply } from "../../core/define.ts";
import { type Filters, filterParams } from "../../core/filters.ts";
import { ApiError, api } from "./api.ts";
import { go, useUrl } from "./router.ts";
import type { ChangeRequest, FullRecord, Me, RecordView, Resource } from "./types.ts";

/** What to read. Every option is optional. */
export interface RecordsQuery {
  search?: string;
  filters?: Filters;
  sort?: string;
  dir?: "asc" | "desc";
  offset?: number;
}
/**
 * The result of a change: done, perhaps with a message and a link, or waiting for someone to
 * approve it. If nobody knows whether it was done, you get an ApiError with the code "unknown".
 */
export type ActionResult = ({ status: "done" } & Reply) | { status: "pending"; proposal: string };
export type EndpointResult<T> =
  { status: "done"; result: T } | { status: "pending"; proposal: string };

const path = (...parts: string[]) => parts.map(encodeURIComponent).join("/");

/** The person who is signed in, and what they may see and do. */
export function useMe(): Me | undefined {
  return useQuery({ queryKey: ["me"], queryFn: () => api<Me>("me"), staleTime: 60_000 }).data;
}

/** A resource's columns and actions. Undefined if this person can't read it. */
export const useResource = (name: string): Resource | undefined =>
  useMe()?.resources.find((r) => r.name === name);

/** Up to 50 records this person may see. */
export function useRecords(
  resource: string,
  q: RecordsQuery = {},
): UseQueryResult<{ rows: RecordView[]; more: boolean }, ApiError> {
  const params = new URLSearchParams(filterParams(q.filters ?? {}));
  if (q.search) params.set("search", q.search);
  if (q.sort) params.set("sort", q.sort);
  if (q.dir) params.set("dir", q.dir);
  if (q.offset) params.set("offset", String(q.offset));
  const query = params.toString();
  return useQuery({
    queryKey: ["records", resource, "page", query],
    queryFn: () => api(`${path("r", resource)}?${query}`),
    placeholderData: keepPreviousData,
  });
}

/** One record with its version and the actions this person can run on it. */
export const useRecord = (
  resource: string,
  id: string | undefined,
): UseQueryResult<FullRecord, ApiError> =>
  useQuery({
    queryKey: ["record", resource, id],
    queryFn: () => api(path("r", resource, id as string)),
    enabled: id !== undefined,
  });

/** Counts records or measures a number column. Values are exact decimal text. */
export function useAggregate(
  resource: string,
  { filters, ...q }: AggregateQuery,
): UseQueryResult<
  { rows: { group: string | null; title?: string; value: string | null }[]; more: boolean },
  ApiError
> {
  const params = new URLSearchParams(filterParams(filters ?? {}));
  for (const [key, value] of Object.entries(q)) if (value) params.set(key, value);
  const query = params.toString();
  return useQuery({
    queryKey: ["records", resource, "aggregate", query],
    queryFn: () => api(`${path("aggregate", resource)}?${query}`),
  });
}

/** Everything on screen may be out of date after a change, so all of it is read again. */
function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "me" });
}

/** Runs an action, such as "edit". `version` comes from the record the person was looking at. */
export function useAction(
  resource: string,
  action: string,
): UseMutationResult<
  ActionResult,
  ApiError,
  { id: string; version: string; reason: string; input?: Record<string, unknown> }
> {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, input = {}, ...body }) =>
      api(path("r", resource, id, action), "POST", { ...body, input }),
    // After a failure too: it often means the record changed in the meantime.
    onSettled: refresh,
  });
}

/**
 * What waits for someone to decide, such as what an agent suggests, as far as this person may see
 * it: their own requests, and those they may decide on. Give a resource, and perhaps the id of a
 * record, to only get requests about that.
 */
export function useWaiting(
  resource?: string,
  id?: string,
): UseQueryResult<ChangeRequest[], ApiError> {
  return useQuery({
    queryKey: ["requests"],
    queryFn: () => api<ChangeRequest[]>("requests"),
    // Agents and other people ask for things while a page is open.
    refetchInterval: 15_000,
    select: (all) =>
      all.filter(
        (r) =>
          r.status === "pending" &&
          (resource === undefined || r.resource === resource) &&
          (id === undefined || r.record === id),
      ),
  });
}

/** Approves a request, which then runs at once, or turns it down with a note for whoever asked. */
export function useDecision(): UseMutationResult<
  Reply,
  ApiError,
  { id: string; approve: true } | { id: string; approve: false; note: string }
> {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...d }) =>
      d.approve
        ? api(path("requests", id, "approve"), "POST", {})
        : api(path("requests", id, "reject"), "POST", { note: d.note }),
    onSettled: refresh,
  });
}

/** Calls an endpoint that only reads. */
export const useEndpoint = <T = unknown>(
  name: string,
  input: Record<string, unknown> = {},
): UseQueryResult<T, ApiError> =>
  useQuery({
    queryKey: ["endpoint", name, input],
    queryFn: async () => {
      const call = await api<EndpointResult<T>>(path("endpoints", name), "POST", { input });
      if (call.status === "done") return call.result;
      throw new ApiError("This endpoint makes changes. Use useEndpointAction for it.", 0);
    },
  });

/** Calls an endpoint that changes something. */
export function useEndpointAction<T = unknown>(
  name: string,
): UseMutationResult<
  EndpointResult<T>,
  ApiError,
  { reason: string; input?: Record<string, unknown> }
> {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body) => api(path("endpoints", name), "POST", body),
    onSettled: refresh,
  });
}

/** Values kept in the address, so a link to this page shows the same thing. */
export function useAddress(): [URLSearchParams, (changes: Record<string, string | null>) => void] {
  const { search, pathname } = useUrl();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    go(next.size ? `${pathname}?${next}` : pathname, true);
  };
  return [params, update];
}
