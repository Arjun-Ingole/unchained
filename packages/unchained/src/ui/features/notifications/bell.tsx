import { useMutation } from "@tanstack/react-query";
import { Bell, Bot, Check, CircleAlert, Inbox, KeyRound, type LucideIcon, X } from "lucide-react";
import { useState } from "react";
import {
  Button,
  cx,
  Icon,
  IconButton,
  Link,
  Popover,
  Problem,
  Skeleton,
  When,
} from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";
import type { Notification } from "../../lib/types.ts";
import { NOTIFICATIONS, UNREAD_DOT, useNotifications } from "./use-notifications.ts";

const LOOKS: Record<Notification["type"], { icon: LucideIcon; tone: string }> = {
  request: { icon: Inbox, tone: "text-accent" },
  approved: { icon: Check, tone: "text-good" },
  rejected: { icon: X, tone: "text-bad" },
  failed: { icon: CircleAlert, tone: "text-bad" },
  access: { icon: KeyRound, tone: "text-ink-3" },
  agent: { icon: Bot, tone: "text-ink-3" },
};

function Item({ n, onOpen }: { n: Notification; onOpen: () => void }) {
  const { icon, tone } = LOOKS[n.type];
  return (
    <li className="border-b border-line/60 last:border-0">
      <Link
        to={n.link}
        onClick={onOpen}
        className="flex gap-2.5 px-3 py-2.5 hover:bg-hover focus-visible:-outline-offset-2"
      >
        <Icon of={icon} className={cx("mt-0.5 size-4", tone)} />
        <span className="min-w-0 flex-1">
          <span className={cx("block break-words", n.read ? "text-ink-2" : "font-medium")}>
            {n.text}
          </span>
          <span className="text-small">
            <When at={n.at} />
          </span>
        </span>
        {!n.read && (
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent-solid">
            <span className="sr-only">Unread</span>
          </span>
        )}
      </Link>
    </li>
  );
}

const Loading = () => (
  <div role="status" className="space-y-4 p-3">
    <span className="sr-only">Loading</span>
    {["w-64", "w-52", "w-60"].map((width) => (
      <Skeleton key={width} className={cx("h-3", width)} />
    ))}
  </div>
);

/** What needs this person's attention, next to the app's name. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const q = useNotifications();
  const read = useMutation({
    mutationFn: (which: { ids: number[] } | { all: true }) =>
      api("notifications/read", "POST", which),
    onSettled: () => queryClient.invalidateQueries({ queryKey: NOTIFICATIONS }),
  });
  const unread = q.data?.unread ?? 0;
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <Popover
      title="Notifications"
      align="start"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void q.refetch();
      }}
      trigger={<IconButton label={label} icon={Bell} className={cx(unread > 0 && UNREAD_DOT)} />}
    >
      <div className="w-[min(380px,calc(100vw-16px))]">
        <div className="sticky top-0 z-10 flex h-10 items-center justify-between border-b border-line bg-raised pl-3 pr-1.5">
          <h2 className="font-medium">Notifications</h2>
          {unread > 0 && (
            <Button
              tone="ghost"
              size="sm"
              loading={read.isPending && "all" in read.variables}
              onClick={() => read.mutate({ all: true })}
            >
              Mark all as read
            </Button>
          )}
        </div>
        {q.data?.items.length ? (
          <ul>
            {q.data.items.map((n) => (
              <Item
                key={n.id}
                n={n}
                onOpen={() => {
                  if (!n.read) read.mutate({ ids: [n.id] });
                  setOpen(false);
                }}
              />
            ))}
          </ul>
        ) : q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : q.data ? (
          <div className="px-6 py-10 text-center">
            <p className="font-medium">You're all caught up</p>
            <p className="mt-1 text-balance text-ink-3">
              Requests that need you, and answers to yours, appear here.
            </p>
          </div>
        ) : (
          <Loading />
        )}
      </div>
    </Popover>
  );
}
