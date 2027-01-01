import { Bot } from "lucide-react";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";

const SIZES = {
  sm: "size-[18px] text-[8.5px]",
  md: "size-6 text-[10px]",
  lg: "size-9 text-[13px]",
};

const initials = (name: string) => {
  const parts = name.trim().split(/\s+/);
  const last = parts.length > 1 ? parts.at(-1) : "";
  return `${parts[0]?.[0] ?? ""}${last?.[0] ?? ""}`.toUpperCase();
};

/** Decoration next to a name. Agents get a square with an icon, so they never pass for a person. */
export const Avatar = ({
  name,
  agent = false,
  size = "md",
}: {
  name: string;
  agent?: boolean;
  size?: keyof typeof SIZES;
}) => (
  <span
    aria-hidden="true"
    className={cx(
      "inline-grid shrink-0 select-none place-items-center font-semibold leading-none tracking-normal",
      SIZES[size],
      agent
        ? "rounded-[5px] bg-accent-soft text-accent"
        : "rounded-full bg-active text-ink-2 shadow-[inset_0_0_0_1px_var(--line-strong)]",
    )}
  >
    {agent ? <Icon of={Bot} className="size-[65%]" /> : initials(name)}
  </span>
);
