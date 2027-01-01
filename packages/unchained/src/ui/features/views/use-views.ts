import { useMutation, useQuery } from "@tanstack/react-query";
import type { View } from "../../../core/views.ts";
import { toast } from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";

export type { View };

/** In the address: the view a list is shown in, or that it is shown without one. */
export const VIEW = "v";
export const ALL = "all";

/** Every view this person can open, in their own order. */
export const useViews = () =>
  useQuery({ queryKey: ["views"], queryFn: () => api<View[]>("views"), staleTime: 60_000 });

export const viewPath = (v: Pick<View, "id" | "resource" | "query">) =>
  `/r/${v.resource}?${v.query}${v.query && "&"}${VIEW}=${v.id}`;
export const allPath = (resource: string) => `/r/${resource}?${VIEW}=${ALL}`;

const parts = (query: string) =>
  [...new URLSearchParams(query)].map(([k, v]) => `${k}=${v}`).sort();
/** Whether two lists show the same records in the same order. */
export const sameQuery = (a: string, b: string) =>
  JSON.stringify(parts(a)) === JSON.stringify(parts(b));

const reload = () => queryClient.invalidateQueries({ queryKey: ["views"] });
const failed = (e: Error) =>
  toast({ title: "Couldn't change the view", description: e.message, tone: "bad" });

/** Changes that are made with one press, from a menu. */
export function useViewChanges() {
  const arrange = useMutation({
    mutationFn: (body: { resource: string; order: string[]; first: string | null }) =>
      api("arrange-views", "POST", body),
    onSettled: reload,
    onError: failed,
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; query: string; columns: string[] | null }) =>
      api(`views/${id}`, "PATCH", body),
    onSettled: reload,
    onError: failed,
    onSuccess: () => toast({ title: "View saved", tone: "good" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`views/${id}`, "DELETE"),
    onSettled: reload,
    onError: failed,
  });
  return { arrange, update, remove };
}
export { reload as reloadViews };
