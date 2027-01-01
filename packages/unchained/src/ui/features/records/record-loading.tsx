import { cx, Skeleton } from "../../components/index.ts";

/** Holds the place of a record until it is here. */
export const RecordLoading = ({ columns, page }: { columns: number; page: boolean }) => (
  <div
    role="status"
    className={cx("space-y-4 py-6", page ? "mx-auto w-full max-w-5xl px-6" : "px-5")}
  >
    <span className="sr-only">Loading</span>
    <Skeleton className="h-5 w-40" />
    <Skeleton className="h-7 w-24" />
    {Array.from({ length: Math.min(columns, 8) }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: these never change
      <Skeleton key={i} className="h-3 w-56" />
    ))}
  </div>
);
