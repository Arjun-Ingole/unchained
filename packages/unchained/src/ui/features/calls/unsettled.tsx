import { useMutation } from "@tanstack/react-query";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { Reply } from "../../../core/define.ts";
import type { UnsettledCall } from "../../../core/unsettled.ts";
import { Button, Data, FormError, Icon, Link, When } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { recordPath } from "../records/cell.tsx";
import { refresh } from "../records/use-form.ts";
import { toastDone } from "./reply.ts";
import { SettleDialog } from "./settle-dialog.tsx";
import { useCalls } from "./use-calls.ts";

const inRecord = (c: UnsettledCall) => c.resourceLabel !== "";

function Item({ call: c, named }: { call: UnsettledCall; named: boolean }) {
  const [settling, setSettling] = useState<boolean | null>(null);
  const retry = useMutation({
    mutationFn: () => api<Reply>(`calls/${c.id}/retry`, "POST"),
    onSuccess: (reply) => toastDone(`${c.actionLabel}: done`, c.title, reply),
    onSettled: refresh,
  });
  if (c.status === "running") {
    return (
      <li className="flex items-start gap-2 rounded-lg bg-canvas px-3 py-2">
        <Icon of={LoaderCircle} className="mt-0.5 size-4 text-ink-3" />
        <p>
          <span className="font-medium">{c.actionLabel}</span> is running
          {c.actor && `, started by ${c.actor.name}`}
        </p>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2">
      <Icon of={TriangleAlert} className="mt-0.5 size-4 text-warn" />
      <div className="min-w-0 flex-1 space-y-2 break-words">
        <div>
          <p className="font-medium">
            {c.actionLabel}
            {named && inRecord(c) && (
              <>
                {" "}
                {c.bare ? (
                  `${c.title} (${c.resourceLabel})`
                ) : (
                  <Link to={recordPath(c.resource, c.record)} className="hover:underline">
                    {c.title}
                  </Link>
                )}
              </>
            )}
            {c.answered ? ": not saved here" : ": outcome unknown"}
          </p>
          <p className="text-ink-2">
            {!c.bare
              ? c.note
              : c.canSettle
                ? "Nobody who may run this can look into it any more. Check in the other service how it ended."
                : "You can't look into this. Someone who may run it has to say how it ended."}
          </p>
          <p className="text-ink-2">
            {c.actor ? `Started by ${c.actor.name}` : "Started"}{" "}
            {c.sentAt && <When at={c.sentAt} />}
          </p>
        </div>
        {Object.keys(c.input).length > 0 && <Data value={c.input} />}
        {c.canSettle && (
          <div className="flex flex-wrap gap-2">
            {c.canRetry && (
              <Button size="sm" loading={retry.isPending} onClick={() => retry.mutate()}>
                {c.answered ? "Save the result" : "Try again safely"}
              </Button>
            )}
            <Button size="sm" onClick={() => setSettling(true)}>
              It was done
            </Button>
            {!c.answered && (
              <Button size="sm" onClick={() => setSettling(false)}>
                It wasn't done
              </Button>
            )}
          </div>
        )}
        <FormError error={retry.error} />
      </div>
      {settling !== null && (
        <SettleDialog call={c} done={settling} onClose={() => setSettling(null)} />
      )}
    </li>
  );
}

/** Calls that need someone to find out how they ended, with the ways to end them. */
export function Unsettled({
  of,
  named = false,
  className = "",
}: {
  of: (c: UnsettledCall) => boolean;
  /** Says which record it is about, where that isn't clear. */
  named?: boolean;
  className?: string;
}) {
  const calls = useCalls().data?.filter(of);
  if (!calls?.length) return null;
  return (
    <ul aria-label="Unknown outcomes" className={`space-y-2 ${className}`}>
      {calls.map((c) => (
        <Item key={c.id} call={c} named={named} />
      ))}
    </ul>
  );
}
