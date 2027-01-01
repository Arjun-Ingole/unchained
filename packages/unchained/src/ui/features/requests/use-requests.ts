import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import type { ChangeRequest } from "../../lib/types.ts";

/** Everything that is still waiting. */
export const useRequests = () =>
  useQuery({
    queryKey: ["requests"],
    queryFn: () => api<ChangeRequest[]>("requests"),
    refetchInterval: 15_000,
  });

/** What was decided, newest first, in pages. `mine` leaves out requests by other people. */
export const useDecided = (mine: boolean, enabled: boolean) =>
  useInfiniteQuery({
    queryKey: ["decided-requests", mine],
    queryFn: ({ pageParam }) =>
      api<{ rows: ChangeRequest[]; next: string | null }>(
        `decided-requests?${new URLSearchParams({
          ...(mine ? { mine: "1" } : {}),
          ...(pageParam ? { after: pageParam } : {}),
        })}`,
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.next ?? undefined,
    enabled,
  });

/** One request by its address, for links to one that is on no page yet. */
export const useRequest = (id: string | undefined) =>
  useQuery({
    queryKey: ["requests", id],
    queryFn: () => api<ChangeRequest>(`requests/${encodeURIComponent(id ?? "")}`),
    enabled: !!id,
  });
