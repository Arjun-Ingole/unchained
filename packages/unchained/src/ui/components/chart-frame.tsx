import { ChartNoAxesColumn, Table2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefCallback, useCallback, useState } from "react";
import { ticks } from "../lib/ticks.ts";
import { IconButton } from "./button.tsx";

export type Format = (value: number) => string;
export const SERIES = [1, 2, 3, 4, 5].map((n) => `var(--series-${n})`);

/** The chart's width in pixels, so text and lines are never stretched. */
export function useWidth(): [RefCallback<HTMLDivElement>, number] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLDivElement) => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e?.contentRect.width ?? 0)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}

interface FrameProps {
  title: string;
  /** What is counted, over which time, e.g. "Paid invoices, last 30 days". */
  note?: string | undefined;
  /** The same numbers as a table, for people who can't or don't want to read the picture. */
  columns: string[];
  rows: string[][];
  legend?: ReactNode;
  children: ReactNode;
}

/** Title, legend and the switch between the picture and the table. */
export function ChartFrame({ title, note, columns, rows, legend, children }: FrameProps) {
  const [table, setTable] = useState(false);
  return (
    <figure className="group/chart min-w-0">
      <figcaption className="mb-3 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{title}</p>
          {note && <p className="truncate text-small text-ink-3">{note}</p>}
        </div>
        <IconButton
          size="sm"
          label={table ? "Show as chart" : "Show as table"}
          icon={table ? ChartNoAxesColumn : Table2}
          aria-pressed={table}
          onClick={() => setTable(!table)}
        />
      </figcaption>
      {!rows.length ? (
        <p className="grid h-40 place-items-center text-ink-3">No data for this period</p>
      ) : table ? (
        <div className="max-h-72 overflow-auto">
          <table aria-label={title} className="w-full">
            <thead className="sticky top-0 bg-panel text-small text-ink-3">
              <tr>
                {columns.map((c, i) => (
                  <th
                    key={c}
                    scope="col"
                    className={`border-b border-line py-1.5 font-normal ${i ? "pl-4 text-right" : "text-left"}`}
                  >
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row[0]}>
                  {row.map((value, i) => (
                    <td
                      key={columns[i]}
                      className={`border-b border-line/60 py-1.5 ${i ? "pl-4 text-right tabular-nums" : ""}`}
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {legend}
          {children}
        </>
      )}
    </figure>
  );
}

/** The drawing area. One Tab stop; the arrow keys walk through the points and read them out. */
export function Plot({
  ref,
  title,
  points,
  at,
  onMove,
  nearest,
  spoken,
  children,
}: {
  ref: RefCallback<HTMLDivElement>;
  title: string;
  points: number;
  at: number | null;
  onMove: (at: number | null) => void;
  /** Which point belongs to this distance from the left edge. */
  nearest: (x: number) => number;
  spoken: string;
  children: ReactNode;
}) {
  const last = points - 1;
  const keys = (e: KeyboardEvent) => {
    const to = {
      ArrowRight: at === null ? 0 : Math.min(last, at + 1),
      ArrowLeft: at === null ? last : Math.max(0, at - 1),
      Home: 0,
      End: last,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onMove(to);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a chart is not a form control
    <div
      ref={ref}
      role="group"
      aria-label={`${title}. Use the left and right arrow keys to read values.`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move through the points
      tabIndex={0}
      className="relative rounded-sm"
      onKeyDown={keys}
      onBlur={() => onMove(null)}
      onPointerLeave={() => onMove(null)}
      onPointerMove={(e) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        onMove(Math.max(0, Math.min(last, nearest(x))));
      }}
    >
      {children}
      <p aria-live="polite" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

const TOP = 8;
const BOTTOM = 24;
export const HEIGHT = 200;
export const PLOT = { top: TOP, bottom: HEIGHT - BOTTOM };

/** Turns values into heights, and measures the room the axis labels need. */
export function scale(values: number[], format: Format) {
  const axis = ticks(values);
  const low = axis[0] ?? 0;
  const high = axis.at(-1) ?? 1;
  const y = (v: number) => PLOT.top + ((high - v) / (high - low)) * (PLOT.bottom - PLOT.top);
  const left = Math.max(...axis.map((t) => format(t).length)) * 6.5 + 12;
  return { axis, y, left };
}

export const Grid = ({
  axis,
  y,
  left,
  right,
  format,
}: ReturnType<typeof scale> & { right: number; format: Format }) =>
  axis.map((t) => (
    <g key={t}>
      <line
        x1={left}
        x2={right}
        y1={Math.round(y(t)) + 0.5}
        y2={Math.round(y(t)) + 0.5}
        className={t === 0 ? "stroke-line-strong" : "stroke-line"}
      />
      <text
        x={left - 8}
        y={y(t) + 4}
        textAnchor="end"
        className="fill-ink-3 text-tiny tabular-nums"
      >
        {format(t)}
      </text>
    </g>
  ));

/** The widest label in pixels, roughly, for deciding how many fit side by side. */
export const widest = (labels: string[]) => Math.max(1, ...labels.map((l) => l.length)) * 6.5;

/** The values under the pointer. Positioned inside the plot and kept away from its edges. */
export const ChartTip = ({
  x,
  y,
  width,
  title,
  values,
}: {
  x: number;
  y: number;
  width: number;
  title: string;
  values: { label?: string; value: string; color: string }[];
}) => (
  <div
    className="pointer-events-none absolute z-10 rounded-md bg-raised px-2.5 py-1.5 shadow-popup"
    style={{
      top: y,
      left: x,
      transform: `translate(${x > width / 2 ? "calc(-100% - 10px)" : "10px"}, -50%)`,
    }}
  >
    <p className="whitespace-nowrap text-small text-ink-3">{title}</p>
    {values.map((v) => (
      <p key={v.label ?? ""} className="flex items-center gap-2 whitespace-nowrap">
        <svg className="h-0.5 w-2.5 shrink-0" aria-hidden="true">
          <rect width="10" height="2" rx="1" fill={v.color} />
        </svg>
        <span className="font-semibold tabular-nums">{v.value}</span>
        {v.label && <span className="text-ink-2">{v.label}</span>}
      </p>
    ))}
  </div>
);
