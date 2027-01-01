import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";

const TONES = {
  plain: "bg-active text-ink-2",
  accent: "bg-accent-soft text-accent",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
};

/** A short fact about something, e.g. "Beta" or a count. For the state of a record, use Status. */
export const Badge = ({
  children,
  tone = "plain",
}: {
  children: ReactNode;
  tone?: keyof typeof TONES;
}) => (
  <span
    className={cx(
      "inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center whitespace-nowrap rounded-[5px] px-1.5 text-tiny font-medium tabular-nums",
      TONES[tone],
    )}
  >
    {children}
  </span>
);

/**
 * An active filter or chosen item that can be removed. Extra props go to its main part, so it can
 * be the trigger of a Popover or Menu that edits it.
 */
export const Chip = ({
  label,
  value,
  onRemove,
  className,
  ...props
}: ComponentProps<"button"> & {
  label?: string | undefined;
  value: string;
  onRemove?: () => void;
}) => {
  const text = (
    <>
      {label && <span className="text-ink-3">{label}</span>}
      <span className="max-w-48 truncate">{value}</span>
    </>
  );
  const part = "inline-flex items-center gap-1.5 px-2 focus-visible:-outline-offset-2";
  const press = props.onClick || props["aria-haspopup"];
  return (
    <span className="inline-flex h-control-sm shrink-0 items-stretch overflow-hidden whitespace-nowrap rounded-md bg-raised text-small shadow-[inset_0_0_0_1px_var(--line-strong)]">
      {press ? (
        <button
          type="button"
          {...props}
          className={cx(part, "hover:bg-hover data-popup-open:bg-active", className)}
        >
          {text}
        </button>
      ) : (
        <span className={part}>{text}</span>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${label ?? ""} ${value}`.replace(/\s+/g, " ")}
          onClick={onRemove}
          className="grid w-6 place-items-center border-l border-line text-ink-3 hover:bg-hover hover:text-ink focus-visible:-outline-offset-2"
        >
          <Icon of={X} className="size-3" />
        </button>
      )}
    </span>
  );
};
