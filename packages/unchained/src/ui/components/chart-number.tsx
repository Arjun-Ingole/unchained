import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { compact } from "../lib/format.ts";
import type { Format } from "./chart-frame.tsx";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";
import { Link } from "./link.tsx";

const W = 96;
const H = 28;

/** A small line without axes. The number next to it carries the meaning. */
const Trend = ({ values }: { values: number[] }) => {
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((v, i) => [
    3 + (i / (values.length - 1)) * (W - 6),
    H - 4 - ((v - low) / span) * (H - 8),
  ]);
  const [endX, endY] = points.at(-1) ?? [0, 0];
  return (
    <svg width={W} height={H} className="hidden shrink-0 @min-[210px]:block" aria-hidden="true">
      <polyline
        points={points.map((p) => p.join(",")).join(" ")}
        fill="none"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="stroke-line-control"
      />
      <circle cx={endX} cy={endY} r="2.5" fill="var(--series-1)" />
    </svg>
  );
};

/** One number that matters, with how it changed. */
export function NumberStat({
  label,
  value,
  format = compact,
  change,
  trend,
  to,
}: {
  label: string;
  value: number;
  format?: Format;
  change?: {
    /** 0.12 is up 12 percent. */
    by: number;
    /** What it is compared with, e.g. "last month". */
    since: string;
    /** Which direction is good news. Leave out when neither is. */
    good?: "up" | "down";
  };
  trend?: number[];
  /** Where to see what is behind the number. */
  to?: string;
}) {
  const up = (change?.by ?? 0) >= 0;
  const tone =
    !change?.good || !change.by
      ? "text-ink-2"
      : (change.good === "up") === up
        ? "text-good"
        : "text-bad";
  return (
    <div className="@container min-w-0">
      <p className="truncate text-ink-2">
        {to ? (
          <Link to={to} className="rounded-sm hover:text-ink hover:underline">
            {label}
          </Link>
        ) : (
          label
        )}
      </p>
      <div className="mt-1 flex items-end justify-between gap-3">
        <p className="truncate text-[26px] font-semibold leading-8 tracking-[-0.022em]">
          {format(value)}
        </p>
        {trend && trend.length > 1 && <Trend values={trend} />}
      </div>
      {change && (
        <p className="mt-0.5 flex items-center gap-1 text-small text-ink-3">
          <span className={cx("inline-flex items-center gap-0.5 font-medium tabular-nums", tone)}>
            {change.by !== 0 && (
              <Icon of={up ? ArrowUpRight : ArrowDownRight} className="size-3.5" />
            )}
            {change.by !== 0 && <span className="sr-only">{up ? "Up" : "Down"}</span>}
            {Math.abs(Math.round(change.by * 1000) / 10)}%
          </span>
          from {change.since}
        </p>
      )}
    </div>
  );
}
