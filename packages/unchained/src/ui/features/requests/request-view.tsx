import { useMutation } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  CircleAlert,
  KeyRound,
  type LucideIcon,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Reply } from "../../../core/define.ts";
import {
  Actor,
  ask,
  Badge,
  Button,
  cx,
  FormError,
  Icon,
  IconButton,
  PageBody,
  Status,
  When,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";
import { words } from "../../lib/format.ts";
import type { ChangeRequest, Me } from "../../lib/types.ts";
import { follow, toastDone } from "../calls/reply.ts";
import { Unsettled } from "../calls/unsettled.tsx";
import { refresh } from "../records/use-form.ts";
import { ImportDetails } from "./import-details.tsx";
import { RejectDialog } from "./reject-dialog.tsx";
import { RequestDetails } from "./request-details.tsx";
import { titleOf } from "./requests.ts";

const Note = ({
  icon,
  tone = "plain",
  children,
}: {
  icon: LucideIcon;
  tone?: "plain" | "warn" | "bad";
  children: ReactNode;
}) => (
  <div
    className={cx(
      "flex items-start gap-2 rounded-lg px-3 py-2",
      { plain: "bg-canvas", warn: "bg-warn-soft", bad: "bg-bad-soft" }[tone],
    )}
  >
    <Icon
      of={icon}
      className={cx(
        "mt-0.5 size-4",
        { plain: "text-ink-3", warn: "text-warn", bad: "text-bad" }[tone],
      )}
    />
    <div className="min-w-0 break-words">{children}</div>
  </div>
);

const roles = (needs: string[]) =>
  new Intl.ListFormat(undefined, { type: "disjunction" }).format(needs.map((n) => `“${words(n)}”`));

/** How it ended, or what it is waiting for. */
function Outcome({ request: r, me }: { request: ChangeRequest; me: Me }) {
  const own = r.requester.id === me.user.id;
  const by = r.decidedBy ? ` by ${r.decidedBy}` : "";
  switch (r.status) {
    case "done":
      return (
        <Note icon={Check}>
          <p>Approved{by}, and done.</p>
          {r.note && <p className="text-ink-2">{r.note}</p>}
          {r.link && (
            <Button size="sm" className="mt-1.5" onClick={() => r.link && follow(r.link)}>
              {r.link.label}
            </Button>
          )}
        </Note>
      );
    case "executing":
      return (
        <Note icon={TriangleAlert} tone="warn">
          Approved{by}, and running now.
        </Note>
      );
    case "failed":
      return (
        <Note icon={CircleAlert} tone="bad">
          <p className="font-medium">Approved{by}, but it failed</p>
          {r.note && <p>{r.note}</p>}
        </Note>
      );
    case "unknown":
      return (
        <Note icon={TriangleAlert} tone="warn">
          <p className="font-medium">Approved{by}, but nobody knows how it ended</p>
          <p>{r.note}</p>
        </Note>
      );
    case "withdrawn":
      return <Note icon={X}>{r.note}</Note>;
    case "rejected":
      return (
        <Note icon={X} tone="bad">
          <p className="font-medium">Rejected{by}</p>
          {r.note && <p>“{r.note}”</p>}
        </Note>
      );
  }
  if (r.stale) {
    return (
      <Note icon={TriangleAlert} tone="warn">
        The record changed after this was asked, so it can't be approved any more.{" "}
        {r.canDecide && !own
          ? "Reject it, so they can check the record and ask again."
          : "Open the record and ask again if it is still needed."}
      </Note>
    );
  }
  if (r.canDecide) return null;
  return (
    <Note icon={ShieldCheck}>
      {r.needs.length
        ? `Waiting for someone with the role ${roles(r.needs)}.`
        : `Waiting for ${r.requester.name}.`}
      {own && r.needs.length > 0 && " You can't approve your own request."}
    </Note>
  );
}

export function RequestView({
  request: r,
  me,
  onBack,
  onDecided,
  onFailed,
}: {
  request: ChangeRequest;
  me: Me;
  /** Back to the list, where there is only room for one of the two. */
  onBack: () => void;
  onDecided: () => void;
  onFailed: () => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const title = titleOf(r);
  const file = r.import && r.readable && me.resources.find((x) => x.name === r.resource);
  const approve = useMutation({
    mutationFn: () => api<Reply>(`requests/${r.id}/approve`, "POST"),
    onSuccess: (reply) => {
      toastDone("Approved and done", title, reply);
      onDecided();
    },
    onError: onFailed,
    onSettled: refresh,
  });
  const start = async () => {
    const sure =
      !r.danger ||
      (await ask({
        title: `Approve “${r.actionLabel}”?`,
        text: `It runs at once on ${r.title}, in the name of ${r.requester.name}.`,
        confirm: "Approve and run",
        danger: true,
      }));
    if (sure && !approve.isPending) approve.mutate();
  };
  const can = r.canDecide && !r.stale && r.readable;
  useCommands([
    {
      label: "Approve",
      group: title,
      icon: Check,
      keys: "a",
      disabled: !can,
      run: () => void start(),
    },
    {
      label: "Reject",
      group: title,
      icon: X,
      keys: "r",
      disabled: !r.canDecide,
      run: () => setRejecting(true),
    },
  ]);
  // Failing to run shows up as the request's own state. Other errors need saying here.
  const error = r.status === "failed" || r.status === "unknown" ? null : approve.error;
  return (
    <article aria-label={title} className="flex min-h-0 flex-1 flex-col">
      <PageBody>
        <div className="mx-auto max-w-2xl space-y-6 px-4 py-5 sm:px-6 sm:py-6">
          <div>
            <IconButton
              label="Back to the list"
              icon={ArrowLeft}
              onClick={onBack}
              className="-ml-2 mb-1 lg:hidden"
            />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="min-w-0 break-words text-display font-semibold">{title}</h2>
              {r.status !== "pending" && <Status value={r.status} label={STATUS[r.status]} />}
              {r.danger && r.status === "pending" && <Badge tone="bad">Handle with care</Badge>}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5">
              <Actor
                actor={
                  r.agent
                    ? { kind: "agent", name: r.agent.name, owner: r.requester.name }
                    : { kind: "human", name: r.requester.name }
                }
              />
              {r.agent && <Badge tone="accent">Agent</Badge>}
              <span className="text-ink-2">asked for this</span>
              <When at={r.createdAt} />
            </div>
            <blockquote className="mt-3 whitespace-pre-wrap break-words border-l-2 border-line-strong pl-3 text-ink-2">
              {r.reason}
            </blockquote>
          </div>
          <Outcome request={r} me={me} />
          <Unsettled of={(c) => c.request === r.id} />
          {file && !["pending", "executing"].includes(r.status) ? (
            <p className="text-ink-3">
              The file was deleted, because nobody has to decide about it any more. The audit log
              keeps every change that was made.
            </p>
          ) : file ? (
            <ImportDetails request={r} resource={file} />
          ) : (
            <RequestDetails request={r} me={me} />
          )}
        </div>
      </PageBody>
      {r.canDecide && (
        <footer className="shrink-0 border-t border-line">
          <div className="mx-auto max-w-2xl space-y-2.5 px-4 py-3 sm:px-6">
            <FormError error={error} />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                tone={r.danger ? "danger" : "primary"}
                keys="a"
                disabled={!can}
                loading={approve.isPending}
                onClick={() => void start()}
              >
                Approve and run
              </Button>
              <Button keys="r" onClick={() => setRejecting(true)}>
                Reject
              </Button>
              {r.mfa && can && (
                <span className="flex items-center gap-1.5 text-ink-3">
                  <Icon of={KeyRound} className="size-3.5" /> You may have to confirm it's you
                </span>
              )}
            </div>
          </div>
        </footer>
      )}
      {rejecting && (
        <RejectDialog
          id={r.id}
          title={title}
          onClose={() => setRejecting(false)}
          onRejected={onDecided}
        />
      )}
    </article>
  );
}

export const STATUS: Record<ChangeRequest["status"], string> = {
  pending: "Waiting",
  executing: "Running",
  done: "Done",
  failed: "Failed",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  unknown: "Unknown",
};
