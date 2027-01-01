import { isMac } from "../lib/commands.ts";
import { cx } from "./cx.ts";

const NAMES: Record<string, string> = {
  mod: isMac ? "⌘" : "Ctrl",
  shift: isMac ? "⇧" : "Shift",
  Enter: "↵",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
};
const SPOKEN: Record<string, string> = {
  mod: isMac ? "Command" : "Control",
  shift: "Shift",
  ArrowUp: "Up arrow",
  ArrowDown: "Down arrow",
};
const parts = (keys: string) => keys.split(" ").map((chord) => chord.split("+"));

/** For aria-keyshortcuts. Sequences such as "g r" have no standard form, so they return nothing. */
export const ariaKeys = (keys?: string) =>
  !keys || keys.includes(" ") ? undefined : keys.replace("mod", isMac ? "Meta" : "Control");

/** Draws a shortcut in the form useCommands takes, e.g. "mod+k" or "g r". */
export const Kbd = ({
  keys,
  tone = "plain",
  always = false,
}: {
  keys: string;
  /** "tip" is for tooltips, "solid" for filled buttons. */
  tone?: "plain" | "tip" | "solid";
  /** Also on touch screens, where shortcuts are normally left out. */
  always?: boolean;
}) => (
  <kbd
    className={cx(
      "flex w-fit shrink-0 items-center gap-1 font-sans",
      !always && "pointer-coarse:hidden",
    )}
  >
    <span className="sr-only">
      {parts(keys)
        .map((chord) => chord.map((k) => SPOKEN[k] ?? k.toUpperCase()).join(" "))
        .join(" then ")}
    </span>
    {parts(keys).map((chord, i) => (
      <span
        // biome-ignore lint/suspicious/noArrayIndexKey: the order never changes
        key={i}
        aria-hidden="true"
        className={cx(
          "inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] px-1 text-[10.5px] font-medium leading-none",
          {
            plain: "border border-line-strong text-ink-3",
            tip: "bg-white/12 text-tip-ink-2",
            solid: "bg-black/15 text-on-solid",
          }[tone],
        )}
      >
        {chord.map((k) => NAMES[k] ?? k.toUpperCase()).join(isMac ? "" : " ")}
      </span>
    ))}
  </kbd>
);
