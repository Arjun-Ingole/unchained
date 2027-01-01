import { useQuery } from "@tanstack/react-query";
import type { UnsettledCall } from "../../../core/unsettled.ts";
import { api } from "../../lib/api.ts";

/** Calls to other services that are running, or that nobody knows the outcome of. */
export const useCalls = () =>
  useQuery({
    queryKey: ["calls"],
    queryFn: () => api<UnsettledCall[]>("calls"),
    refetchInterval: 15_000,
  });
