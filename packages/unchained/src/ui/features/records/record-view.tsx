import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Ellipsis,
  Link2,
  Maximize2,
  Minimize2,
  Pencil,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  cx,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  PageBody,
  PageHeader,
  Problem,
  Skeleton,
} from "../../components/index.ts";
import { ApiError, api } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";
import type {
  Action,
  AuditEntry,
  FullRecord,
  Resource,
  RecordView as Row,
} from "../../lib/types.ts";
import { Unsettled } from "../calls/unsettled.tsx";
import { ActionDialog } from "./action-dialog.tsx";
import { recordPath, titleOf } from "./cell.tsx";
import { copy } from "./copy.ts";
import { History } from "./history.tsx";
import { RecordFields } from "./record-fields.tsx";
import { RecordLoading } from "./record-loading.tsx";
import { Related } from "./related.tsx";
import { Waiting } from "./waiting.tsx";

const MAX_BUTTONS = 3;
/** Holding j passes many records. Only the one they stop at is read, and logged as read. */
const PAUSE = 120;

function useSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), PAUSE);
    return () => clearTimeout(t);
  }, []);
  return settled;
}

/** One record, beside its list or on a page of its own. Give it a key, so each starts fresh. */
export function RecordView({
  resource: r,
  id,
  row,
  mode,
  position,
  backTo,
  onStep,
  onClose,
  onResize,
}: {
  resource: Resource;
  id: string;
  /** What the list already knows, shown until the whole record is here. */
  row: Row | undefined;
  mode: "panel" | "page";
  /** "3 of 84", when it was opened from a list. */
  position: string | undefined;
  /** The list it belongs to, as it was. */
  backTo: string;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  /** Left out where there is only room for one of the two. */
  onResize: (() => void) | undefined;
}) {
  const settled = useSettled();
  const path = `r/${r.name}/${encodeURIComponent(id)}`;
  const rec = useQuery({
    queryKey: ["record", r.name, id],
    queryFn: () => api<FullRecord>(path),
    enabled: settled || !row,
    placeholderData: row && { ...row, actions: [] },
    // Every read of a sensitive value is logged, so don't read again at each change of window.
    refetchOnWindowFocus: !r.columns.some((c) => c.sensitive),
  });
  const log = useQuery({
    queryKey: ["history", r.name, id],
    queryFn: () => api<AuditEntry[]>(`${path}/history`),
    enabled: rec.isSuccess && !rec.isPlaceholderData,
  });
  const [action, setAction] = useState<Action | null>(null);
  const box = useRef<HTMLElement>(null);
  const record = rec.data;
  const allowed = r.actions.filter((a) => record?.actions.some((x) => x.key === a.key));
  const title = record ? titleOf(r, record) : id;
  const buttons = allowed.length > MAX_BUTTONS ? allowed.slice(0, MAX_BUTTONS - 1) : allowed;
  const overflow = allowed.filter((a) => !buttons.includes(a));
  const copyLink = () => copy(location.origin + recordPath(r.name, id), "Link");
  const copyId = () => copy(id, "ID");

  useCommands([
    ...allowed.map((a) => ({
      label: a.label,
      group: title,
      icon: a.key === "edit" ? Pencil : Zap,
      ...(a.key === "edit" ? { keys: "e" } : {}),
      run: () => setAction(a),
    })),
    { label: "Copy link", group: title, icon: Link2, keys: "shift+c", run: copyLink },
    { label: "Copy ID", group: title, icon: Copy, run: copyId },
    ...(onResize
      ? [
          {
            label: mode === "page" ? "Show beside the list" : "Open as a full page",
            group: title,
            icon: mode === "page" ? Minimize2 : Maximize2,
            keys: "o",
            run: onResize,
          },
        ]
      : []),
  ]);

  const controls = (
    <>
      {position && (
        <>
          <span className="mr-1 whitespace-nowrap tabular-nums text-ink-3 max-sm:hidden">
            {position}
          </span>
          <IconButton label="Previous" keys="k" icon={ChevronUp} onClick={() => onStep(-1)} />
          <IconButton label="Next" keys="j" icon={ChevronDown} onClick={() => onStep(1)} />
        </>
      )}
      <IconButton label="Copy link" keys="shift+c" icon={Link2} onClick={copyLink} />
      {onResize && (
        <IconButton
          label={mode === "page" ? "Show beside the list" : "Open as a full page"}
          keys="o"
          icon={mode === "page" ? Minimize2 : Maximize2}
          onClick={onResize}
        />
      )}
      <IconButton label="Close" keys="Escape" icon={X} onClick={onClose} />
    </>
  );
  const page = mode === "page";
  return (
    <section
      ref={box}
      aria-label={title}
      className={cx(
        "flex min-w-0 flex-col",
        page ? "flex-1" : "w-[440px] shrink-0 border-l border-line",
      )}
    >
      {page ? (
        <PageHeader
          title={title}
          parents={[{ label: r.label, to: backTo }]}
          actions={<div className="-mr-2 flex items-center gap-0.5">{controls}</div>}
        />
      ) : (
        <header className="flex h-[calc(var(--control)+17px)] shrink-0 items-center gap-0.5 border-b border-line pl-5 pr-2">
          <span className="mr-auto truncate text-ink-3">{r.label}</span>
          {controls}
        </header>
      )}
      {rec.error ? (
        <Problem
          error={rec.error}
          {...(rec.error instanceof ApiError && rec.error.status === 404
            ? {}
            : { retry: () => rec.refetch() })}
        />
      ) : !record ? (
        <RecordLoading columns={r.columns.length} page={page} />
      ) : (
        <PageBody>
          <div
            className={
              page
                ? "mx-auto grid max-w-5xl gap-x-12 gap-y-7 px-4 py-6 sm:px-6 xl:grid-cols-[minmax(0,1fr)_340px]"
                : "space-y-7 px-5 py-5"
            }
          >
            <div className="min-w-0 space-y-7">
              <div>
                <h2 className="text-balance break-words text-display font-semibold">{title}</h2>
                <div className="mt-3 flex min-h-control flex-wrap gap-2">
                  {rec.isPlaceholderData && !rec.error && r.actions.length > 0 && (
                    <Skeleton className="h-control w-40" />
                  )}
                  {buttons.map((a) => (
                    <Button
                      key={a.key}
                      tone={a.danger ? "plain-danger" : "plain"}
                      keys={a.key === "edit" ? "e" : undefined}
                      onClick={() => setAction(a)}
                    >
                      {a.label}
                    </Button>
                  ))}
                  <Menu trigger={<IconButton label="More" icon={Ellipsis} tone="plain" />}>
                    {overflow.map((a) => (
                      <MenuItem
                        key={a.key}
                        icon={Zap}
                        danger={a.danger}
                        onSelect={() => setAction(a)}
                      >
                        {a.label}
                      </MenuItem>
                    ))}
                    {overflow.length > 0 && <MenuSeparator />}
                    <MenuItem icon={Link2} keys="shift+c" onSelect={copyLink}>
                      Copy link
                    </MenuItem>
                    <MenuItem icon={Copy} onSelect={copyId}>
                      Copy ID
                    </MenuItem>
                  </Menu>
                </div>
                <Waiting resource={r.name} id={id} />
                <Unsettled
                  className="mt-4"
                  of={(c) => c.resource === r.name && c.record === record.id}
                />
              </div>
              <RecordFields resource={r} record={record} roomy={page} />
              {settled && <Related resource={r} id={record.id} links={record.links} roomy={page} />}
            </div>
            <section
              aria-label="Activity"
              className={cx("min-w-0 border-t border-line pt-5", page && "xl:border-0 xl:pt-0")}
            >
              <h3 className="font-medium">Activity</h3>
              <History entries={log.data} resource={r} error={log.error} />
            </section>
          </div>
        </PageBody>
      )}
      {action && record && (
        <ActionDialog
          resource={r}
          record={record}
          action={action}
          onClose={() => setAction(null)}
        />
      )}
    </section>
  );
}
