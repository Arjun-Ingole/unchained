import { useMutation, useQuery } from "@tanstack/react-query";
import type { View } from "../../../core/views.ts";
import { toast } from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";

export type { View };

/** Every view this person can open, in their own order. */
export const useViews = () =>
  useQuery({ queryKey: ["views"], queryFn: () => api<View[]>("views"), staleTime: 60_000 });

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
