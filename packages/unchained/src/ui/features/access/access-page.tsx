import { useMutation } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Empty,
  PageBody,
  PageHeader,
  Problem,
  SkeletonRows,
  toast,
  When,
} from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";
import { time, words } from "../../lib/format.ts";
import type { Me } from "../../lib/types.ts";
import { AskRole } from "./ask-role.tsx";
import { DecidedRequests } from "./decided-requests.tsx";
import { hoursText } from "./duration.ts";
import { type AccessRequest, useAccess } from "./use-access.ts";

const row = "flex min-h-row flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/60 py-2.5";

/** A person's own roles and requests. Admins decide on the People page. */
export function AccessPage({ me }: { me: Me }) {
  const q = useAccess();
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    mutationFn: (id: string) => api(`access/${encodeURIComponent(id)}/cancel`, "POST"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["access"] }),
    onSuccess: () => toast({ title: "Request cancelled", tone: "good" }),
    onError: (e) => toast({ title: "Couldn't cancel it", description: e.message, tone: "bad" }),
  });
  const mine = q.data?.requests.filter((r) => r.person.id === me.user.id) ?? [];
  const pending = mine.filter((r) => r.status === "pending");
  const waitingFor = new Set(pending.map((r) => r.role));
  const roles = q.data?.roles.filter((r) => !waitingFor.has(r)) ?? [];
  const ask = (
    <Button tone="primary" onClick={() => setAsking(true)}>
      Ask for a role
    </Button>
  );
  return (
    <>
      <PageHeader title="Access" actions={roles.length > 0 && ask} />
      <PageBody width={q.data ? "text" : "full"}>
        {q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : !q.data ? (
          <SkeletonRows rows={4} />
        ) : (
          <>
            <MyRoles me={me} temporary={q.data.temporary} alone={!mine.length} />
            {pending.length > 0 && (
              <section className="mt-8">
                <h2 className="text-ink-3">Waiting for an admin</h2>
                <ul>
                  {pending.map((r: AccessRequest) => (
                    <li key={r.id} className={row}>
                      <div className="min-w-0 flex-1">
                        <p>
                          <span className="font-medium">{words(r.role)}</span>{" "}
                          <span className="text-ink-2">{hoursText(r.hours)}</span>
                        </p>
                        <p className="break-words text-ink-2">{r.reason}</p>
                        <p className="text-ink-3">
                          Asked <When at={r.createdAt} />
                        </p>
                      </div>
                      <Button
                        loading={cancel.isPending && cancel.variables === r.id}
                        onClick={() => cancel.mutate(r.id)}
                      >
                        Cancel request
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <DecidedRequests requests={mine.filter((r) => r.status !== "pending")} />
          </>
        )}
      </PageBody>
      {asking && <AskRole roles={roles} onClose={() => setAsking(false)} />}
    </>
  );
}

function MyRoles({
  me,
  temporary,
  alone,
}: {
  me: Me;
  /** Nothing else is on the page, so an empty list fills it. */
  alone: boolean;
  temporary: { id: string; role: string; expiresAt: string }[];
}) {
  const until = new Map(temporary.map((t) => [t.role, t.expiresAt]));
  if (!me.user.roles.length && alone) {
    return (
      <Empty icon={KeyRound} title="You don't have any roles">
        A role decides what you can see and do here. Ask for the one you need.
      </Empty>
    );
  }
  return (
    <section>
      <h2 className="text-ink-3">Your roles</h2>
      {!me.user.roles.length && <p className={row}>None yet</p>}
      <ul>
        {me.user.roles.map((role) => {
          const end = until.get(role);
          return (
            <li key={role} className={row}>
              <span className="font-medium">{words(role)}</span>
              {end && (
                <>
                  <Badge tone="warn">Temporary</Badge>
                  <span className="ml-auto text-ink-2">Ends {time.format(new Date(end))}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
