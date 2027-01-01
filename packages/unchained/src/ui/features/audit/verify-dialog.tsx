import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Download, type LucideIcon, Upload } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Button, cx, Dialog, FormError, Icon, Spinner } from "../../components/index.ts";
import { ApiError, api, saveFile } from "../../lib/api.ts";
import { count, time } from "../../lib/format.ts";

interface Result {
  ok: boolean;
  entries: number;
  brokenAt?: number;
  truncated?: boolean;
  checkpoint?: { seq: number; at: string };
  anchor?: "checked" | "empty" | "invalid" | "unreachable";
}

const Verdict = ({
  icon,
  tone,
  title,
  children,
}: {
  icon: LucideIcon;
  tone: "good" | "bad";
  title: string;
  children: ReactNode;
}) => (
  <div
    role={tone === "bad" ? "alert" : "status"}
    className={cx(
      "flex gap-2.5 rounded-lg px-3.5 py-3",
      tone === "good" ? "bg-good-soft" : "bg-bad-soft",
    )}
  >
    <Icon of={icon} className={cx("mt-0.5 size-4", tone === "good" ? "text-good" : "text-bad")} />
    <div className="min-w-0">
      <p className="font-medium">{title}</p>
      <div className="text-ink-2">{children}</div>
    </div>
  </div>
);

/** What the check found, in the order of how much it matters. */
function Outcome({ result: r, kept }: { result: Result; kept: boolean }) {
  const at = r.checkpoint && time.format(new Date(r.checkpoint.at));
  if (r.truncated) {
    return (
      <Verdict icon={CircleAlert} tone="bad" title="Entries are missing from the end">
        The log stops at entry {r.entries}, but the checkpoint from {at} proves there were at least{" "}
        {r.checkpoint?.seq}. Look for a backup of the system database.
      </Verdict>
    );
  }
  if (r.brokenAt) {
    return (
      <Verdict icon={CircleAlert} tone="bad" title={`Something is wrong at entry ${r.brokenAt}`}>
        It was changed, or entries around it were removed or replaced.{" "}
        {r.entries
          ? `The ${count(r.entries, "entry", "entries")} before it are intact.`
          : "It is the first entry."}
      </Verdict>
    );
  }
  if (r.anchor === "invalid") {
    return (
      <Verdict icon={CircleAlert} tone="bad" title="The checkpoint isn't genuine">
        {kept
          ? "This app never signed this file, or someone changed it. The entries themselves are intact."
          : "The stored checkpoint was changed, so it can't show whether entries are missing. The entries that are there are intact."}
      </Verdict>
    );
  }
  if (r.anchor === "unreachable") {
    return (
      <Verdict icon={CircleAlert} tone="bad" title="The stored checkpoint couldn't be read">
        The entries that are there are intact, but entries could be missing from the end.
      </Verdict>
    );
  }
  return (
    <Verdict
      icon={CircleCheck}
      tone="good"
      title={`${count(r.entries, "entry", "entries")} intact`}
    >
      {r.checkpoint
        ? `Nothing was changed, and nothing is missing up to the checkpoint from ${at}.`
        : "Nothing was changed or removed in between. To find out whether the end was cut off, compare the log with a checkpoint you kept."}
    </Verdict>
  );
}

/** Checks the whole log, and lets an auditor keep proof of their own. */
export function VerifyDialog({ onClose }: { onClose: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const check = useQuery({
    queryKey: ["audit", "verify"],
    queryFn: () => api<Result>("audit/verify"),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  const compare = useMutation({
    mutationFn: async (kept: File) => {
      const checkpoint = await kept
        .text()
        .then(JSON.parse)
        .catch(() => null);
      if (typeof checkpoint?.signature !== "string") {
        throw new ApiError("This file isn't a checkpoint of the audit log.", 0);
      }
      return api<Result>("audit/verify", "POST", { checkpoint });
    },
  });
  const keep = useMutation({
    mutationFn: async () => {
      const checkpoint = await api<{ seq: number } | null>("audit/checkpoint");
      if (!checkpoint) throw new ApiError("The log is still empty.", 0);
      const text = JSON.stringify(checkpoint, null, 2);
      saveFile(
        new Blob([text], { type: "application/json" }),
        `audit-checkpoint-${checkpoint.seq}.json`,
      );
    },
  });
  const result = compare.data ?? check.data;
  const busy = check.isFetching || compare.isPending;
  return (
    <Dialog
      title="Check the log"
      description="Every entry is signed together with the one before it, so changes leave a trace."
      onClose={onClose}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div aria-live="polite" className="min-h-14">
        {busy ? (
          <p role="status" className="flex items-center gap-2 py-3 text-ink-2">
            <Spinner /> Checking every entry
          </p>
        ) : compare.error || (check.error && !result) ? (
          <FormError error={compare.error ?? check.error} />
        ) : (
          result && <Outcome result={result} kept={!!compare.data} />
        )}
      </div>
      <section className="mt-4 border-t border-line pt-4">
        <h3 className="font-medium">Your own proof</h3>
        <p className="mb-3 mt-0.5 text-ink-2">
          A checkpoint records how long the log is now. Keep the file somewhere else, and compare it
          with the log later to see that nothing was cut off.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button icon={Download} loading={keep.isPending} onClick={() => keep.mutate()}>
            Download checkpoint
          </Button>
          <Button icon={Upload} disabled={busy} onClick={() => file.current?.click()}>
            Compare with a file
          </Button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            aria-label="Checkpoint file"
            onChange={(e) => {
              const [kept] = e.target.files ?? [];
              if (kept) compare.mutate(kept);
              e.target.value = "";
            }}
          />
        </div>
        {keep.error && (
          <div className="mt-3">
            <FormError error={keep.error} />
          </div>
        )}
      </section>
    </Dialog>
  );
}
