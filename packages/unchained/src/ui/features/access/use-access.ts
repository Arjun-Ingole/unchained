import { useQuery } from "@tanstack/react-query";
import type { RoleRequests } from "../../../core/access-requests.ts";
import { api } from "../../lib/api.ts";

type Access = Awaited<ReturnType<RoleRequests["list"]>>;
export type AccessRequest = Access["requests"][number];

/** Your roles and requests. For admins, everyone's requests. */
export const useAccess = () =>
  useQuery({
    queryKey: ["access"],
    queryFn: () => api<Access>("access"),
    refetchInterval: 30_000,
  });

/** How many requests this person could decide now. */
export const useWaitingForMe = () =>
  useAccess().data?.requests.filter((r) => r.canDecide).length ?? 0;
