import { KeyRound } from "lucide-react";
import { useState } from "react";
import { Avatar, Button, Empty, Problem, SkeletonRows, When } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import { DecidedRequests } from "../access/decided-requests.tsx";
import { hoursText } from "../access/duration.ts";
import { type AccessRequest, useAccess } from "../access/use-access.ts";
import { ReasonDialog } from "./reason-dialog.tsx";

/** What other people asked for, for an admin to decide. */
export function AccessDecisions() {
  const q = useAccess();
  const [open, setOpen] = useState<{ request: AccessRequest; approve: boolean } | null>(null);
  if (q.error) return <Problem error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <SkeletonRows rows={3} />;
  const waiting = q.data.requests.filter((r) => r.status === "pending");
  const decided = q.data.requests.filter((r) => r.status !== "pending");
  return (
    <div className="mx-auto max-w-3xl px-4 py-5 sm:px-6">
      {waiting.length ? (
        <ul>
          {waiting.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-start gap-x-3 gap-y-3 border-b border-line/60 py-4 first:pt-0"
            >
              <Avatar name={r.person.name} />
              <div className="min-w-0 flex-1 basis-60">
                <p className="flex items-baseline gap-2">
                  <span className="truncate font-medium">{r.person.name}</span>
                  <When at={r.createdAt} />
                </p>
                <p className="text-ink-2">
                  Asks for <span className="font-medium text-ink">{words(r.role)}</span>{" "}
                  {hoursText(r.hours)}
                </p>
                <p className="mt-1 break-words text-ink-2">{r.reason}</p>
              </div>
              {r.canDecide ? (
                <div className="ml-auto flex gap-2">
                  <Button onClick={() => setOpen({ request: r, approve: false })}>Reject</Button>
                  <Button onClick={() => setOpen({ request: r, approve: true })}>Approve</Button>
                </div>
              ) : (
                <p className="ml-9 text-ink-3 sm:ml-auto">Another admin has to decide this.</p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={KeyRound} title="Nobody is waiting for access">
          When someone asks for a role, it appears here.
        </Empty>
      )}
      <DecidedRequests requests={decided} showPerson />
      {open && <Decide {...open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const Decide = ({
  request: r,
  approve,
  onClose,
}: {
  request: AccessRequest;
  approve: boolean;
  onClose: () => void;
}) => (
  <ReasonDialog
    title={
      approve
        ? `Give ${r.person.name} the ${words(r.role)} role?`
        : `Reject ${r.person.name}'s request?`
    }
    text={
      !approve
        ? "They don't get the role and will see your reason."
        : r.hours === null
          ? "They have it from now until an admin removes it."
          : `They have it ${hoursText(r.hours)}, counted from now. Then it ends by itself.`
    }
    confirm={approve ? "Give role" : "Reject request"}
    danger={!approve}
    hint="Shown to them and saved in the audit log."
    placeholder={approve ? "Agreed with their manager" : "Ask the finance team to do this for you"}
    done={approve ? `${r.person.name} has the ${words(r.role)} role` : "Request rejected"}
    send={(reason) =>
      api(`access/${encodeURIComponent(r.id)}/${approve ? "approve" : "reject"}`, "POST", {
        reason,
      })
    }
    onClose={onClose}
  />
);
