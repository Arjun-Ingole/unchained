import { words } from "../lib/format.ts";
import { cx } from "./cx.ts";

const GOOD = /^(active|open|approved|succeeded|enabled|published|delivered)$/i;

const DONE = /^(paid|done|complete|completed|closed)$/i;

const WARN =
  /^(on_hold|pending|executing|started|proposed|paused|unknown|invited|trialing|draft)$/i;

const BAD = /^(failed|rejected|denied|overdue|past_due|blocked|suspended|banned|removed)$/i;

/** `label` says what to call it, which also decides the colour of a code such as 0 or 1. */
export function Status({ value: stored, label }: { value: string; label?: string }) {
  const value = label?.replace(/ /g, "_") || stored;
  const color = GOOD.test(value)
    ? "text-good"
    : DONE.test(value)
      ? "text-accent"
      : WARN.test(value)
        ? "text-warn"
        : BAD.test(value)
          ? "text-bad"
          : "text-ink-3";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-bottom">
      <svg viewBox="0 0 14 14" className={cx("size-3.5 shrink-0", color)} aria-hidden="true">
        {DONE.test(value) ? (
          <>
            <circle cx="7" cy="7" r="6" fill="currentColor" />
            <path d="M4.4 7.2 6.2 9l3.4-3.8" stroke="var(--panel)" strokeWidth="1.5" fill="none" />
          </>
        ) : (
          <>
            <circle cx="7" cy="7" r="5.25" stroke="currentColor" strokeWidth="1.5" fill="none" />
            {WARN.test(value) && <path d="M7 4a3 3 0 0 1 0 6Z" fill="currentColor" />}
            {GOOD.test(value) && <circle cx="7" cy="7" r="2.25" fill="currentColor" />}
            {BAD.test(value) && (
              <path d="m5.2 5.2 3.6 3.6m0-3.6L5.2 8.8" stroke="currentColor" strokeWidth="1.5" />
            )}
          </>
        )}
      </svg>
      {label ?? words(stored)}
    </span>
  );
}
