import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cx } from "./cx.ts";
import { Icon, Spinner } from "./icon.tsx";
import { ariaKeys, Kbd } from "./kbd.tsx";
import { type Side, Tooltip } from "./tooltip.tsx";

/**
 * One primary button per view at most. "danger" does something harmful when pressed;
 * "plain-danger" opens the dialog that asks about it.
 */
export type Tone = "plain" | "primary" | "danger" | "plain-danger" | "ghost";
type Size = "sm" | "md";

const plain =
  "border border-line-strong bg-raised shadow-[0_1px_1px_rgb(0_0_0/0.04)] enabled:hover:bg-hover enabled:active:bg-active data-popup-open:bg-active";
const TONES: Record<Tone, string> = {
  plain: `${plain} text-ink`,
  "plain-danger": `${plain} text-bad`,
  primary:
    "bg-accent-solid text-on-solid enabled:hover:bg-accent-solid-hover enabled:active:bg-accent-solid-hover",
  danger:
    "bg-bad-solid text-on-solid enabled:hover:bg-bad-solid-hover enabled:active:bg-bad-solid-hover",
  ghost:
    "text-ink-2 enabled:hover:bg-active/70 enabled:hover:text-ink enabled:active:bg-active data-popup-open:bg-active data-popup-open:text-ink",
};
const base =
  "relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md font-medium transition-[background-color,border-color,color,opacity] disabled:opacity-45";

interface Shared {
  tone?: Tone;
  size?: Size;
  /** Shows a spinner and ignores clicks, without changing the button's width. */
  loading?: boolean;
  /** Shortcut to show. Register the key itself with useCommands. */
  keys?: string | undefined;
}

export function Button({
  tone = "plain",
  size = "md",
  loading = false,
  icon,
  keys,
  className,
  children,
  onClick,
  ...props
}: ComponentProps<"button"> & Shared & { icon?: LucideIcon }) {
  return (
    <button
      type="button"
      aria-keyshortcuts={ariaKeys(keys)}
      aria-busy={loading || undefined}
      {...props}
      // Stays focusable while loading, so keyboard users don't lose their place.
      aria-disabled={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={cx(
        base,
        TONES[tone],
        size === "sm" ? "h-control-sm px-2 text-small" : "h-control px-2.5",
        className,
      )}
    >
      <span className={cx("inline-flex items-center gap-1.5", loading && "opacity-0")}>
        {icon && <Icon of={icon} className="-ml-0.5 size-3.5" />}
        {children}
        {keys && (
          <Kbd keys={keys} tone={tone === "primary" || tone === "danger" ? "solid" : "plain"} />
        )}
      </span>
      {loading && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner />
        </span>
      )}
    </button>
  );
}

/** A square button with only an icon. The label is its tooltip and its accessible name. */
export function IconButton({
  label,
  icon,
  keys,
  side,
  tone = "ghost",
  size = "md",
  loading = false,
  className,
  onClick,
  ...props
}: Omit<ComponentProps<"button">, "children" | "aria-label"> &
  Shared & { label: string; icon: LucideIcon; side?: Side }) {
  return (
    <Tooltip label={label} keys={keys} {...(side ? { side } : {})}>
      <button
        type="button"
        aria-keyshortcuts={ariaKeys(keys)}
        {...props}
        aria-label={label}
        aria-disabled={loading || undefined}
        aria-busy={loading || undefined}
        onClick={loading ? (e) => e.preventDefault() : onClick}
        className={cx(
          base,
          TONES[tone],
          size === "sm" ? "size-control-sm" : "size-control",
          className,
        )}
      >
        {loading ? (
          <Spinner />
        ) : (
          <Icon of={icon} className={size === "sm" ? "size-3.5" : "size-4"} />
        )}
      </button>
    </Tooltip>
  );
}
