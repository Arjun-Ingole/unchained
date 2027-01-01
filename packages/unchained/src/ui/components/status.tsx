import { type Tone, toneIn, toneOf } from "../../core/status.ts";
import { optionLabel, words } from "../lib/format.ts";
import type { Column } from "../lib/types.ts";
import { cx } from "./cx.ts";

const COLOR: Record<Tone, string> = {
  good: "text-good",
  done: "text-accent",
  waiting: "text-warn",
  bad: "text-bad",
  none: "text-ink-3",
};

/** How something is going. Without a `tone`, what it is called decides. */
export function Status({
  value,
  label,
  tone = toneOf(label || value),
}: {
  value: string;
  label?: string;
  tone?: Tone;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-bottom">
      <svg viewBox="0 0 14 14" className={cx("size-3.5 shrink-0", COLOR[tone])} aria-hidden="true">
        {tone === "done" ? (
          <>
            <circle cx="7" cy="7" r="6" fill="currentColor" />
            <path d="M4.4 7.2 6.2 9l3.4-3.8" stroke="var(--panel)" strokeWidth="1.5" fill="none" />
          </>
        ) : (
          <>
            <circle cx="7" cy="7" r="5.25" stroke="currentColor" strokeWidth="1.5" fill="none" />
            {tone === "waiting" && <path d="M7 4a3 3 0 0 1 0 6Z" fill="currentColor" />}
            {tone === "good" && <circle cx="7" cy="7" r="2.25" fill="currentColor" />}
            {tone === "bad" && (
              <path d="m5.2 5.2 3.6 3.6m0-3.6L5.2 8.8" stroke="currentColor" strokeWidth="1.5" />
            )}
          </>
        )}
      </svg>
      {label ?? words(value)}
    </span>
  );
}

/** One of a column's choices. Only a status gets a circle: a role or a plan is just a name. */
export function ChoiceLabel({
  of,
  value,
}: {
  of: Pick<Column, "tones" | "optionLabels">;
  value: string;
}) {
  const label = optionLabel(of, value);
  return of.tones ? <Status value={value} label={label} tone={toneIn(of.tones, value)} /> : label;
}
