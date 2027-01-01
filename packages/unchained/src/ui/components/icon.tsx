import { LoaderCircle, type LucideIcon } from "lucide-react";
import { cx } from "./cx.ts";

/** A decorative icon. The text or label next to it says what it means. */
export const Icon = ({ of: Glyph, className }: { of: LucideIcon; className?: string }) => (
  <Glyph className={cx("shrink-0", className ?? "size-4")} strokeWidth={1.75} aria-hidden="true" />
);

export const Spinner = ({ className }: { className?: string }) => (
  <Icon of={LoaderCircle} className={cx("animate-spin", className ?? "size-3.5")} />
);
