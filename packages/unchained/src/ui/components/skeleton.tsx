import { cx } from "./cx.ts";

/** Holds the place of content that is loading. Give it the size of what it stands for. */
export const Skeleton = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cx("animate-skeleton block rounded bg-active", className ?? "h-3 w-24")}
  />
);

const WIDTHS = ["w-40", "w-28", "w-36", "w-24", "w-32", "w-44", "w-28", "w-36"];

/** Placeholder lines for a list or table. They line up with real rows, so nothing jumps. */
export const SkeletonRows = ({ rows = 8 }: { rows?: number }) => (
  <div role="status">
    <span className="sr-only">Loading</span>
    {WIDTHS.slice(0, rows).map((width, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: these never change
      <div key={i} className="flex h-row items-center gap-8 border-b border-line/60 px-4">
        <Skeleton className={cx("h-2.5", width)} />
        <Skeleton className="h-2.5 w-20" />
        <Skeleton className="ml-auto h-2.5 w-16" />
      </div>
    ))}
  </div>
);
