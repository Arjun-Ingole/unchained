import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import type { Notification } from "../../lib/types.ts";

export const NOTIFICATIONS = ["notifications"];

export const useNotifications = () =>
  useQuery({
    queryKey: NOTIFICATIONS,
    queryFn: () => api<{ unread: number; items: Notification[] }>("notifications"),
    refetchInterval: 20_000,
  });

export const useUnread = (): number => useNotifications().data?.unread ?? 0;

/** A dot in the corner of an icon button. Say the number in its label too. */
export const UNREAD_DOT =
  "after:absolute after:right-1 after:top-1 after:size-2 after:rounded-full after:bg-accent-solid after:shadow-[0_0_0_2px_var(--canvas)]";
