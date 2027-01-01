import {
  CircleAlert,
  CircleCheck,
  Clock,
  type LucideIcon,
  TriangleAlert,
  X,
  Zap,
} from "lucide-react";
import { useState } from "react";
import type { BulkItem, BulkResult } from "../../../core/actions.ts";
import { inSentence } from "../../../core/words.ts";
import {
  Button,
  Dialog,
  Icon,
  IconButton,
  Link,
  Menu,
  MenuItem,
  toast,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";
import { count, list } from "../../lib/format.ts";
import { go } from "../../lib/router.ts";
import type { Action, RecordView, Resource } from "../../lib/types.ts";
import { recordPath, titleOf } from "./cell.tsx";
import { startValues } from "./form.ts";
import { FormDialog } from "./form-dialog.tsx";
import { useForm } from "./use-form.ts";

const MAX_BUTTONS = 3;

/** Floats above the list while records are selected. */
export function BulkBar({
  actions,
  selected,
  onRun,
  onClear,
}: {
  actions: Action[];
  selected: number;
  onRun: (action: Action) => void;
  onClear: () => void;
}) {
  const group = `${selected} selected`;
  useCommands(actions.map((a) => ({ label: a.label, group, icon: Zap, run: () => onRun(a) })));
  const few = actions.length <= MAX_BUTTONS;
  return (
    <div
      role="toolbar"
      aria-label="Selected records"
      className="animate-toast absolute inset-x-0 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-24px)] items-center gap-1.5 rounded-lg bg-raised p-1.5 pl-3 shadow-popup"
    >
      <span role="status" className="mr-1.5 whitespace-nowrap font-medium tabular-nums">
        {group}
      </span>
      {few && (
        <span className="contents max-sm:hidden">
          {actions.map((a) => (
            <Button
              key={a.key}
              tone={a.danger ? "plain-danger" : "plain"}
              className="max-sm:hidden"
              onClick={() => onRun(a)}
            >
              {a.label}
            </Button>
          ))}
        </span>
      )}
      <span className={few ? "sm:hidden" : ""}>
        <Menu side="top" trigger={<Button>Actions</Button>}>
          {actions.map((a) => (
            <MenuItem key={a.key} danger={a.danger} onSelect={() => onRun(a)}>
              {a.label}
            </MenuItem>
          ))}
        </Menu>
      </span>
      <IconButton label="Clear the selection" keys="Escape" side="top" icon={X} onClick={onClear} />
    </div>
  );
}

const LOOKS: Record<BulkItem["status"], { icon: LucideIcon; tone: string; label: string }> = {
  failed: { icon: CircleAlert, tone: "text-bad", label: "Failed" },
  unknown: { icon: TriangleAlert, tone: "text-warn", label: "Outcome unknown" },
  pending: { icon: Clock, tone: "text-warn", label: "Waiting for approval" },
  done: { icon: CircleCheck, tone: "text-good", label: "Done" },
};
const ORDER = ["unknown", "failed", "pending", "done"] as const;

const summary = (r: BulkResult) =>
  list(
    [
      r.unknown && `${r.unknown} with an unknown outcome`,
      r.failed && `${r.failed} failed`,
      r.pending && `${r.pending} waiting for approval`,
      r.done && `${r.done} done`,
    ].filter((x) => typeof x === "string"),
  );

/** What happened to each record. Shown unless all went well. */
function Results({
  action: a,
  resource: r,
  result,
  titles,
  onKeep,
  onClose,
}: {
  action: Action;
  resource: Resource;
  result: BulkResult;
  titles: Map<string, string>;
  onKeep: (ids: string[]) => void;
  onClose: () => void;
}) {
  const failed = result.results.filter((x) => x.status === "failed").map((x) => x.id);
  const finish = (keep: string[]) => {
    onKeep(keep);
    onClose();
  };
  return (
    <Dialog
      title={`${a.label}: ${summary(result)}`}
      description="Each record was handled on its own."
      onClose={onClose}
      footer={
        <>
          {result.pending > 0 && (
            <Button tone="ghost" className="mr-auto" onClick={() => go("/requests?tab=mine")}>
              View requests
            </Button>
          )}
          <Button tone="ghost" onClick={() => finish([])}>
            Clear selection
          </Button>
          {failed.length > 0 && (
            <Button tone="primary" onClick={() => finish(failed)}>
              Keep {failed.length} failed selected
            </Button>
          )}
        </>
      }
    >
      <ul className="-my-1">
        {ORDER.flatMap((status) =>
          result.results
            .filter((x) => x.status === status)
            .map((x) => {
              const { icon, tone, label } = LOOKS[status];
              return (
                <li key={x.id} className="flex gap-2.5 border-b border-line/60 py-2 last:border-0">
                  <Icon of={icon} className={`mt-0.5 size-4 ${tone}`} />
                  <div className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-3">
                    <Link
                      to={recordPath(r.name, x.id)}
                      onClick={onClose}
                      className="min-w-0 break-words rounded-sm font-medium hover:underline"
                    >
                      {titles.get(x.id) ?? x.id}
                    </Link>
                    {"message" in x ? (
                      <p className="w-full text-ink-2">{x.message}</p>
                    ) : (
                      <p className="text-ink-3">{label}</p>
                    )}
                  </div>
                </li>
              );
            }),
        )}
      </ul>
    </Dialog>
  );
}

const NAMED = 3;
/** "INV-1, INV-2, INV-3 and 4 more" */
function named(titles: string[]): string {
  const rest = titles.length - NAMED;
  return list(rest > 1 ? [...titles.slice(0, NAMED), `${rest} more`] : titles);
}

export function BulkDialog({
  resource: r,
  action: a,
  records: given,
  onSelect,
  onClose,
}: {
  resource: Resource;
  action: Action;
  records: RecordView[];
  onSelect: (ids: string[]) => void;
  onClose: () => void;
}) {
  // The list reloads afterwards and may no longer hold these, so remember them as they were.
  const [records] = useState(given);
  const [result, setResult] = useState<BulkResult | null>(null);
  const titles = new Map(records.map((x) => [x.id, titleOf(r, x)]));
  const editing = a.key === "edit";
  const form = useForm<BulkResult>({
    fields: a.fields,
    initial: startValues(a.fields),
    mode: editing ? "bulk" : "run",
    send: (input, reason) =>
      api(`bulk/${r.name}/${a.key}`, "POST", {
        records: records.map(({ id, version }) => ({ id, version })),
        input,
        reason,
      }),
    onDone: (answer) => {
      if (answer.failed || answer.unknown) return setResult(answer);
      onSelect([]);
      onClose();
      toast({
        title: `${a.label}: ${summary(answer)}`,
        tone: "good",
        ...(answer.pending
          ? { action: { label: "View", run: () => go("/requests?tab=mine") } }
          : {}),
      });
    },
  });
  if (result) {
    return <Results {...{ action: a, resource: r, result, titles, onClose }} onKeep={onSelect} />;
  }
  const total = count(records.length, r.singular, inSentence(r.label));
  return (
    <FormDialog
      title={`${a.label}: ${total}`}
      description={
        <>
          <p className="font-medium text-ink">{named([...titles.values()])}</p>
          <p>{editing ? "Only the fields you fill in change, on every record." : a.description}</p>
        </>
      }
      form={form}
      titleField={r.title}
      submit={a.approval === "always" ? "Send for approval" : editing ? `Change ${total}` : a.label}
      danger={a.danger}
      blocked={editing && !form.changed.length}
      approval={a.approval}
      mfa={a.mfa}
      onClose={onClose}
    />
  );
}
