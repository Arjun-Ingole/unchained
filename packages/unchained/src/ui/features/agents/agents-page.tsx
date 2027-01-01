import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, Plus } from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  ask,
  Button,
  Empty,
  PageBody,
  PageHeader,
  Problem,
  SkeletonRows,
  toast,
} from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";
import { count, day, list, relative } from "../../lib/format.ts";
import type { Me } from "../../lib/types.ts";
import { ConnectAgent } from "./connect-agent.tsx";

interface Agent {
  id: string;
  name: string;
  resources: string[];
  canPropose: boolean;
  /** Where it connected from. Null for an agent that uses a token. */
  site: string | null;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  /** Its owner now needs two-factor, and had not used it when connecting this agent. */
  blocked: boolean;
}

const SOON = 3 * 86_400_000;

function ends(at: string) {
  const left = Date.parse(at) - Date.now();
  if (left > SOON) return { text: `Ends ${day.format(new Date(at))}`, soon: false };
  const hours = Math.max(1, Math.round(left / 3_600_000));
  const time = hours < 48 ? count(hours, "hour") : count(Math.round(hours / 24), "day");
  return { text: `Ends in ${time}`, soon: true };
}

const Row = ({
  agent: a,
  me,
  revoking,
  onRevoke,
}: {
  agent: Agent;
  me: Me;
  revoking: boolean;
  onRevoke: () => void;
}) => {
  const names = a.resources.map((n) => me.resources.find((r) => r.name === n)?.label ?? n);
  const end = ends(a.expiresAt);
  return (
    <li className="flex items-start gap-3 border-b border-line/60 px-4 py-3">
      <Avatar name={a.name} agent />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-medium">{a.name}</span>
          <span className="shrink-0 truncate text-ink-3">{a.site ?? "Token"}</span>
        </p>
        <p className="text-ink-2">
          {a.canPropose ? "Reads and proposes changes to" : "Only reads"} {list(names)}
        </p>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-small text-ink-3">
          {a.blocked && (
            <span className="text-warn">
              Blocked. Sign in with two-factor authentication, then connect it again.
            </span>
          )}
          <span>{a.lastUsedAt ? `Used ${relative(a.lastUsedAt)}` : "Never used"}</span>
          <span className={end.soon ? "text-warn" : undefined}>{end.text}</span>
        </p>
      </div>
      <Button tone="plain-danger" loading={revoking} onClick={onRevoke}>
        Revoke
      </Button>
    </li>
  );
};

export function AgentsPage({ me }: { me: Me }) {
  const q = useQuery({
    queryKey: ["agents"],
    queryFn: () => api<Agent[]>("agents"),
    // A new one can appear at any time: connecting finishes in another tab.
    refetchInterval: 10_000,
  });
  const [adding, setAdding] = useState(false);
  const revoke = useMutation({
    mutationFn: (id: string) => api(`agents/${id}`, "DELETE"),
    onSettled: () => queryClient.invalidateQueries(),
    onSuccess: () => toast({ title: "Access revoked", tone: "good" }),
    onError: (e) => toast({ title: "Couldn't revoke access", description: e.message, tone: "bad" }),
  });
  const confirmRevoke = async (a: Agent) => {
    const ok = await ask({
      title: `Revoke ${a.name}?`,
      text: "It loses access at once, and its waiting requests can no longer be approved. You can connect it again later.",
      confirm: "Revoke access",
      danger: true,
    });
    if (ok) revoke.mutate(a.id);
  };
  const connect = (
    <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>
      Connect agent
    </Button>
  );
  return (
    <>
      <PageHeader title="Agents" actions={!!q.data?.length && connect} />
      <PageBody>
        {q.data?.length ? (
          <>
            <ul>
              {q.data.map((a) => (
                <Row
                  key={a.id}
                  agent={a}
                  me={me}
                  revoking={revoke.isPending && revoke.variables === a.id}
                  onRevoke={() => confirmRevoke(a)}
                />
              ))}
            </ul>
            <p className="px-4 py-3 text-ink-3">
              Agents act for you. They never see sensitive fields, and a person approves every
              change they propose.
            </p>
          </>
        ) : q.data ? (
          <Empty icon={Bot} title="No agents connected" action={connect}>
            An agent acts for you with part of your access. It can read and propose changes, and a
            person approves each one.
          </Empty>
        ) : q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : (
          <SkeletonRows rows={3} />
        )}
      </PageBody>
      {adding && <ConnectAgent me={me} onClose={() => setAdding(false)} />}
    </>
  );
}
