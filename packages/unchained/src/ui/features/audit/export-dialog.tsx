import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import {
  Button,
  Dialog,
  FormError,
  Segmented,
  TextareaField,
  toast,
  useUnsaved,
} from "../../components/index.ts";
import { download } from "../../lib/api.ts";

const FORM = "export-audit";
const MIN_REASON = 8;

/** Downloads the entries that match the current filters. */
export function ExportDialog({ query, onClose }: { query: URLSearchParams; onClose: () => void }) {
  const [format, setFormat] = useState<"csv" | "jsonl">("csv");
  const [reason, setReason] = useState("");
  const run = useMutation({
    mutationFn: () => download(`audit/export?${query}`, "POST", { format, reason }),
    onSuccess: () => {
      toast({ title: "Export downloaded", tone: "good" });
      onClose();
    },
  });
  const guard = useUnsaved(reason !== "" && !run.isSuccess);
  return (
    <Dialog
      title="Export the audit log"
      description={
        query.size ? "Includes every entry that matches your filters." : "Includes every entry."
      }
      onClose={guard(onClose)}
      footer={
        <>
          <Button tone="ghost" onClick={guard(onClose)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM}
            tone="primary"
            loading={run.isPending}
            disabled={reason.trim().length < MIN_REASON}
          >
            Export
          </Button>
        </>
      }
    >
      <form
        id={FORM}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        <div>
          <p aria-hidden="true" className="mb-1 font-medium text-ink-2">
            Format
          </p>
          <Segmented
            label="Format"
            value={format}
            onChange={setFormat}
            options={[
              { value: "csv", label: "Spreadsheet (CSV)" },
              { value: "jsonl", label: "JSON lines" },
            ]}
          />
        </div>
        <TextareaField
          label="Reason"
          hint={`At least ${MIN_REASON} characters. The export is logged with it.`}
          required
          autoFocus
          maxLength={2000}
          value={reason}
          onChange={setReason}
        />
        <FormError error={run.error} />
      </form>
    </Dialog>
  );
}
