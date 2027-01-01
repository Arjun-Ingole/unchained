import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { inSentence } from "../../../core/words.ts";
import {
  Button,
  Chip,
  Dialog,
  FormError,
  Segmented,
  toast,
  useUnsaved,
} from "../../components/index.ts";
import { download } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";
import { count, list as listed } from "../../lib/format.ts";
import type { Resource } from "../../lib/types.ts";
import { describe, linkedKeys } from "./filters.ts";
import { reasonProblem } from "./form.ts";
import { Notices, ReasonField } from "./form-dialog.tsx";
import { useTitles } from "./titles.ts";
import type { List } from "./use-list.ts";

const FORMATS = [
  { value: "csv", label: "CSV" },
  { value: "json", label: "JSON" },
] as const;
type Format = (typeof FORMATS)[number]["value"];
const ABOUT: Record<Format, string> = {
  csv: "Opens in Excel, Numbers and Google Sheets.",
  json: "For scripts and other programs.",
};

/** Saves the records in the current view as a file. */
export function ExportDialog({
  resource: r,
  mfa,
  list,
  onClose,
}: {
  resource: Resource;
  mfa: boolean;
  list: List;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<Format>("csv");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const titles = useTitles(linkedKeys(list.items, r.columns));
  const save = useMutation({
    mutationFn: () => download(`export/${r.name}?${list.query}`, "POST", { format, reason }),
    onSuccess: () => {
      onClose();
      toast({ title: `${r.label} exported`, description: "The file is in your downloads." });
    },
  });
  const close = useUnsaved(reason !== "" && !save.isSuccess)(onClose);
  const submit = () => {
    const why = reasonProblem(reason);
    setProblem(why ?? "");
    if (why) document.getElementById("f-reason")?.focus();
    else if (!save.isPending) save.mutate();
  };
  const n = list.total;
  const hidden = r.columns.filter((c) => c.sensitive).map((c) => c.label);
  const empty = n?.count === 0;
  return (
    <Dialog
      title={`Export ${inSentence(r.label)}`}
      onClose={close}
      footer={
        <>
          <Button tone="ghost" onClick={close}>
            Cancel
          </Button>
          <Button tone="primary" loading={save.isPending} disabled={empty} onClick={submit}>
            Export
          </Button>
        </>
      }
    >
      <Submit run={submit} />
      <div className="space-y-4">
        <section aria-label="What is included" className="rounded-lg bg-canvas px-3.5 py-3">
          <p className="font-medium">
            {!n
              ? "Counting"
              : empty
                ? "Nothing matches, so there is nothing to export"
                : n.more
                  ? `More than ${count(n.count, r.singular, inSentence(r.label))}`
                  : count(n.count, r.singular, inSentence(r.label))}
          </p>
          {list.filtered && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {list.search && <Chip label="Search" value={`“${list.search}”`} />}
              {list.items.map((item) => (
                <Chip key={`${item.column} ${item.op}`} {...describe(item, r.columns, titles)} />
              ))}
            </div>
          )}
          <p className="mt-1.5 text-ink-2">
            {list.filtered ? "Only what matches the current filters" : "The whole list"}, with all{" "}
            {r.columns.length} columns.
            {hidden.length > 0 && ` ${listed(hidden)} stays hidden in the file.`}
          </p>
          {n?.more && <p className="mt-1 text-ink-3">A file holds 10,000 records at most.</p>}
        </section>
        <div>
          <p className="mb-1 font-medium text-ink-2">Format</p>
          <Segmented label="Format" value={format} onChange={setFormat} options={[...FORMATS]} />
          <p className="mt-1 text-small text-ink-3">{ABOUT[format]}</p>
        </div>
        <ReasonField
          form={{
            reason,
            setReason: (v) => {
              setReason(v);
              setProblem("");
            },
            problems: problem ? { reason: problem } : {},
          }}
        />
        <Notices approval="never" mfa={mfa} />
        <FormError error={save.error} />
      </div>
    </Dialog>
  );
}

/** Inside the dialog, so that the shortcut belongs to it. */
function Submit({ run }: { run: () => void }) {
  useCommands([{ label: "Export", keys: "mod+Enter", run }]);
  return null;
}
