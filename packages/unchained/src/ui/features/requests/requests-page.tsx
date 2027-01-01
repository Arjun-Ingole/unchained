import { Inbox } from "lucide-react";
import { useMemo } from "react";
import {
  Avatar,
  Button,
  cx,
  Empty,
  Link,
  PageHeader,
  Problem,
  SkeletonRows,
  Status,
  Tabs,
  When,
} from "../../components/index.ts";
import { useCommands } from "../../lib/commands.ts";
import { useAddress } from "../../lib/hooks.ts";
import { go } from "../../lib/router.ts";
import type { ChangeRequest, Me } from "../../lib/types.ts";
import { Unsettled } from "../calls/unsettled.tsx";
import { prepare } from "../records/prepare.ts";
import { RequestView, STATUS } from "./request-view.tsx";
import { nextAfter, TABS, type Tab, tabOf, titleOf } from "./requests.ts";
import { useDecided, useRequest, useRequests } from "./use-requests.ts";

const EMPTY: Record<Tab, [string, string]> = {
  you: [
    "Nothing is waiting for you",
    "Changes you can approve appear here, including what your agents ask for.",
  ],
  mine: ["You haven't asked for anything", "Changes of yours that need approval appear here."],
  others: ["Nothing is waiting for others", "Requests that someone else has to decide on."],
  decided: ["Nothing has been decided yet", "Approved and rejected requests appear here."],
};

const address = (tab: Tab, id?: string) =>
  `/requests?${new URLSearchParams({ tab, ...(id ? { id } : {}) })}`;

const Row = ({
  request: r,
  tab,
  current,
}: {
  request: ChangeRequest;
  tab: Tab;
  current: boolean;
}) => (
  <li>
    <Link
      to={address(tab, r.id)}
      id={`request-${r.id}`}
      aria-current={current || undefined}
      className={cx(
        "flex gap-2.5 border-b border-line/60 px-4 py-2.5 focus-visible:-outline-offset-2",
        current ? "lg:bg-active" : "hover:bg-hover",
      )}
    >
      <Avatar name={r.agent?.name ?? r.requester.name} agent={!!r.agent} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex gap-3">
          <span className="min-w-0 flex-1 truncate font-medium">{titleOf(r)}</span>
          <When at={r.createdAt} />
        </span>
        <span className="flex gap-3 text-ink-3">
          <span className="min-w-0 flex-1 truncate">
            {r.agent ? `${r.agent.name} for ${r.requester.name}` : r.requester.name}
          </span>
          {r.status !== "pending" ? (
            <Status value={r.status} label={STATUS[r.status]} />
          ) : (
            r.stale && <span className="text-warn">Out of date</span>
          )}
        </span>
      </span>
    </Link>
  </li>
);

export function RequestsPage({ me: given }: { me: Me }) {
  const me = useMemo(() => ({ ...given, resources: given.resources.map(prepare) }), [given]);
  const q = useRequests();
  const [params] = useAddress();
  const user = me.user.id;
  const waiting = q.data ?? [];
  const id = params.get("id") ?? undefined;
  const listed = waiting.find((r) => r.id === id);
  // Not waiting any more, or nothing to see here. Only the server knows.
  const one = useRequest(q.data && !listed ? id : undefined);
  const linked = listed ?? (id ? one.data : undefined);
  const asked = TABS.find((t) => t.value === params.get("tab"))?.value;
  const tab = asked ?? (linked ? tabOf(linked, user) : "you");
  const decided = useDecided(tab === "mine", tab === "mine" || tab === "decided");
  const before = decided.data?.pages.flatMap((p) => p.rows) ?? [];
  // A request can be in both lists for a moment after it was decided.
  const all = [...waiting, ...before.filter((r) => !waiting.some((w) => w.id === r.id))];
  const shown = all.filter((r) => TABS.find((t) => t.value === tab)?.has(r, user));
  // Wide screens always have something open. Phones start with the list.
  const open = linked ?? (id ? undefined : shown[0]);

  const step = (by: number) => {
    const at = shown.findIndex((r) => r.id === open?.id);
    const next = shown[Math.max(0, Math.min(shown.length - 1, at + by))];
    if (!next) return;
    go(address(tab, next.id), true);
    document.getElementById(`request-${next.id}`)?.scrollIntoView({ block: "nearest" });
  };
  const keys = { group: "Requests", keyOnly: true };
  useCommands([
    { ...keys, label: "Next", keys: "j", run: () => step(1) },
    { ...keys, label: "Previous", keys: "k", run: () => step(-1) },
    {
      ...keys,
      label: "Back to the list",
      keys: "Escape",
      disabled: !id,
      run: () => go(address(tab)),
    },
  ]);

  const tabs = TABS.map((t) => ({
    value: t.value,
    label: t.label,
    count:
      t.value === "decided"
        ? undefined
        : waiting.filter((r) => r.status === "pending" && t.has(r, user)).length,
  })).filter((t) => t.value !== "others" || t.count || tab === "others");

  return (
    <>
      <PageHeader title="Requests" />
      {/* Not limited to requests: without this, one that nobody follows up would go unnoticed. */}
      <Unsettled
        named
        className="max-h-[40vh] shrink-0 overflow-y-auto border-b border-line px-4 py-3"
        of={(c) => c.status === "unknown" && (!c.request || c.request !== open?.id)}
      />
      {q.error ? (
        <Problem error={q.error} retry={() => q.refetch()} />
      ) : decided.error ? (
        <Problem error={decided.error} retry={() => decided.refetch()} />
      ) : !q.data || decided.isLoading || one.isLoading ? (
        <SkeletonRows rows={4} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <Tabs
            label="Which requests"
            value={tab}
            onChange={(t) => go(address(t), true)}
            options={tabs}
            className="px-4"
          >
            {!shown.length && !id ? (
              <Empty icon={Inbox} title={EMPTY[tab][0]}>
                {EMPTY[tab][1]}
              </Empty>
            ) : (
              <div className="flex h-full min-h-0">
                {shown.length > 0 && (
                  <ul
                    className={cx(
                      "w-full shrink-0 overflow-y-auto overscroll-contain lg:block lg:w-[340px] lg:border-r lg:border-line",
                      id && "max-lg:hidden",
                    )}
                  >
                    {shown.map((r) => (
                      <Row key={r.id} request={r} tab={tab} current={r.id === open?.id} />
                    ))}
                    {decided.hasNextPage && (
                      <li className="px-4 py-3">
                        <Button
                          size="sm"
                          loading={decided.isFetchingNextPage}
                          onClick={() => void decided.fetchNextPage()}
                        >
                          Show older
                        </Button>
                      </li>
                    )}
                  </ul>
                )}
                <div
                  className={cx("min-w-0 flex-1 flex-col lg:flex", id ? "flex" : "max-lg:hidden")}
                >
                  {open ? (
                    <RequestView
                      key={open.id}
                      request={open}
                      me={me}
                      onBack={() => go(address(tab))}
                      // It leaves "Waiting for you", so the address has to keep it open.
                      onFailed={() => go(address(tab, open.id), true)}
                      onDecided={() => {
                        const next = nextAfter(
                          shown.map((r) => r.id),
                          open.id,
                        );
                        go(address(tab, tab === "you" ? next : open.id), true);
                      }}
                    />
                  ) : (
                    id && (
                      <Empty icon={Inbox} title="This request isn't here">
                        It may belong to something you don't have access to, or the link is wrong.
                      </Empty>
                    )
                  )}
                </div>
              </div>
            )}
          </Tabs>
        </div>
      )}
    </>
  );
}
