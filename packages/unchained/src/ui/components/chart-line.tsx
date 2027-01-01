import { useState } from "react";
import { compact } from "../lib/format.ts";
import {
  ChartFrame,
  ChartTip,
  type Format,
  Grid,
  HEIGHT,
  PLOT,
  Plot,
  SERIES,
  scale,
  useWidth,
  widest,
} from "./chart-frame.tsx";

interface Series {
  name: string;
  /** One value per label. Use null where there is no data, which leaves a gap. */
  values: (number | null)[];
}

const Legend = ({ series }: { series: Series[] }) => (
  <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-2">
    {series.map((s, i) => (
      <li key={s.name} className="flex items-center gap-1.5">
        <svg className="h-0.5 w-3" aria-hidden="true">
          <rect width="12" height="2" rx="1" fill={SERIES[i]} />
        </svg>
        {s.name}
      </li>
    ))}
  </ul>
);

/** Change over time, for up to five series. */
export function LineChart({
  title,
  note,
  labels,
  series,
  format = compact,
}: {
  title: string;
  note?: string;
  labels: string[];
  series: Series[];
  format?: Format;
}) {
  if (series.length > SERIES.length) throw new Error("A line chart takes at most five series.");
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const numbers = series.flatMap((s) => s.values.filter((v) => v !== null));
  const { axis, y, left } = scale(numbers, format);
  const right = width - 8;
  const last = labels.length - 1;
  const step = (right - left) / Math.max(1, last);
  const x = (i: number) => (last ? left + i * step : (left + right) / 2);
  const path = (values: Series["values"]) =>
    values
      .map((v, i) => {
        if (v === null) return "";
        const pen = i && values[i - 1] !== null ? "L" : "M";
        return `${pen}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      })
      .join("");
  const room = widest(labels);
  // The first and last label sit beside their point, so they reach further towards the next one.
  const every = Math.ceil((room * 1.5 + 12) / Math.max(1, step));
  const only = series.length === 1 ? series[0] : undefined;
  const text = (v: number | null | undefined) => (v == null ? "No data" : format(v));
  return (
    <ChartFrame
      title={title}
      note={note}
      columns={["", ...series.map((s) => s.name)]}
      rows={labels.map((l, i) => [l, ...series.map((s) => text(s.values[i]))])}
      legend={!only && <Legend series={series} />}
    >
      <Plot
        ref={ref}
        title={title}
        points={labels.length}
        at={at}
        onMove={setAt}
        nearest={(px) => Math.round((px - left) / step)}
        spoken={
          at === null
            ? ""
            : `${labels[at]}: ${series.map((s) => `${only ? "" : s.name} ${text(s.values[at])}`).join(", ")}`
        }
      >
        <svg width={width} height={HEIGHT} className="block" aria-hidden="true">
          <Grid axis={axis} y={y} left={left} right={right} format={format} />
          {labels.map(
            (l, i) =>
              i % every === 0 && (
                <text
                  key={l}
                  x={x(i)}
                  y={HEIGHT - 5}
                  textAnchor={i === 0 ? "start" : right - x(i) < room / 2 ? "end" : "middle"}
                  className="fill-ink-3 text-tiny tabular-nums"
                >
                  {l}
                </text>
              ),
          )}
          {at !== null && (
            <line
              x1={x(at)}
              x2={x(at)}
              y1={PLOT.top}
              y2={PLOT.bottom}
              className="stroke-line-control"
            />
          )}
          {width > 0 && only && last > 0 && !only.values.includes(null) && (
            <path
              d={`${path(only.values)}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`}
              fill={SERIES[0]}
              opacity="0.08"
            />
          )}
          {width > 0 &&
            series.map((s, i) => (
              <path
                key={s.name}
                d={path(s.values)}
                fill="none"
                stroke={SERIES[i]}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          {at !== null &&
            series.map(
              (s, i) =>
                s.values[at] != null && (
                  <circle
                    key={s.name}
                    cx={x(at)}
                    cy={y(s.values[at])}
                    r="4"
                    fill={SERIES[i]}
                    strokeWidth="2"
                    className="stroke-panel"
                  />
                ),
            )}
        </svg>
        {at !== null && (
          <ChartTip
            x={x(at)}
            y={(PLOT.top + PLOT.bottom) / 2}
            width={width}
            title={labels[at] ?? ""}
            values={series.map((s, i) => ({
              ...(only ? {} : { label: s.name }),
              value: text(s.values[at]),
              color: SERIES[i] as string,
            }))}
          />
        )}
      </Plot>
    </ChartFrame>
  );
}
