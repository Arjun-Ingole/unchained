import { useMutation, useQuery } from "@tanstack/react-query";
import { Monitor, Smartphone } from "lucide-react";
import type { SessionInfo } from "../../../store/sessions.ts";
import {
  ask,
  Badge,
  Button,
  Icon,
  Problem,
  SkeletonRows,
  toast,
  When,
} from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";
import { count, time } from "../../lib/format.ts";
import { describeDevice } from "./device.ts";

type Session = SessionInfo & { current: boolean };

/** Where someone is signed in, and a way to end what they don't recognise. */
export function Sessions() {
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<Session[]>("sessions") });
  const options = {
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["sessions"] }),
    onError: (e: Error) =>
      toast({ title: "Couldn't sign it out", description: e.message, tone: "bad" as const }),
  };
  const end = useMutation({
    mutationFn: (id: string) => api(`sessions/${encodeURIComponent(id)}`, "DELETE"),
    onSuccess: () => toast({ title: "Session signed out", tone: "good" }),
    ...options,
  });
  const endOthers = useMutation({
    mutationFn: () => api<{ ended: number }>("sessions/end-others", "POST"),
    onSuccess: (r) => toast({ title: `${count(r.ended, "session")} signed out`, tone: "good" }),
    ...options,
  });
  const askOthers = async () => {
    const ok = await ask({
      title: "Sign out everywhere else?",
      text: "Every session except this one ends at once. Connected agents keep working.",
      confirm: "Sign out the others",
      danger: true,
    });
    if (ok) endOthers.mutate();
  };
  const sessions = q.data?.toSorted((a, b) => Number(b.current) - Number(a.current));
  return (
    <section aria-labelledby="sessions">
      <div className="flex min-h-control items-center gap-3">
        <h2 id="sessions" className="text-title font-semibold">
          Sessions
        </h2>
        {sessions && sessions.length > 1 && (
          <Button
            tone="plain-danger"
            className="ml-auto"
            loading={endOthers.isPending}
            onClick={askOthers}
          >
            Sign out everywhere else
          </Button>
        )}
      </div>
      <p className="mt-0.5 text-ink-2">
        Where you're signed in. If you don't recognise one, sign it out.
      </p>
      <div className="mt-3 border-t border-line">
        {q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : !sessions ? (
          <SkeletonRows rows={2} />
        ) : (
          <ul>
            {sessions.map((s) => {
              const { name, phone } = describeDevice(s.device);
              return (
                <li key={s.id} className="flex items-center gap-3 border-b border-line/60 py-3">
                  <Icon of={phone ? Smartphone : Monitor} className="size-4 text-ink-3" />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2">
                      <span className="truncate font-medium">{name}</span>
                      {s.current && <Badge tone="good">This session</Badge>}
                    </p>
                    <p className="text-ink-3">
                      {s.current ? (
                        <>
                          Signed in <When at={s.createdAt} />. Ends by{" "}
                          {time.format(new Date(s.expiresAt))}.
                        </>
                      ) : (
                        <>
                          Last used <When at={s.lastSeenAt} />. Signed in <When at={s.createdAt} />.
                        </>
                      )}
                    </p>
                  </div>
                  {!s.current && (
                    <Button
                      tone="plain-danger"
                      loading={end.isPending && end.variables === s.id}
                      onClick={() => end.mutate(s.id)}
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
