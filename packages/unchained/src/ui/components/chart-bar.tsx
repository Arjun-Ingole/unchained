import { useState } from "react";
import { compact } from "../lib/format.ts";
import {
  ChartFrame,
  ChartTip,
  type Format,
  Grid,
  HEIGHT,
  Plot,
  SERIES,
  scale,
  useWidth,
  widest,
} from "./chart-frame.tsx";

interface Bar {
  label: string;
  value: number;
}
interface Props {
  title: string;
  note?: string;
  /** Name of the value column in the table view, e.g. "Invoices". */
  unit: string;
  data: Bar[];
  format?: Format;
}
const COLOR = SERIES[0] as string;

/** Compares named things, such as vendors. Sorted as given; largest first usually reads best. */
export const BarList = ({ title, note, unit, data, format = compact }: Props) => {
  const most = Math.max(...data.map((d) => d.value), 0);
  return (
    <ChartFrame
      title={title}
      note={note}
      columns={["", unit]}
      rows={data.map((d) => [d.label, format(d.value)])}
    >
      <ul className="space-y-2.5">
        {data.map((d) => (
          <li key={d.label} className="group/bar">
            <div className="mb-1 flex gap-3">
              <span className="min-w-0 flex-1 truncate text-ink-2 group-hover/bar:text-ink">
                {d.label}
              </span>
              <span className="tabular-nums">{format(d.value)}</span>
            </div>
            <svg className="block h-1.5 w-full" aria-hidden="true">
              <rect width="100%" height="6" rx="1" className="fill-active" />
              <rect
                width={`${most ? (Math.max(0, d.value) / most) * 100 : 0}%`}
                height="6"
                rx="1"
                fill={COLOR}
              />
            </svg>
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
};

/** Amounts per period, such as payments per month. */
export function BarChart({ title, note, unit, data, format = compact }: Props) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const { axis, y, left } = scale(
    data.map((d) => d.value),
    format,
  );
  const slot = Math.max(1, (width - left) / Math.max(1, data.length));
  const thick = Math.max(1, Math.min(24, slot - Math.max(2, slot * 0.3)));
  const middle = (i: number) => left + slot * (i + 0.5);
  const every = Math.ceil((widest(data.map((d) => d.label)) + 6) / slot);
  /** A column with round corners at its end and a flat side on the baseline. */
  const column = (i: number, value: number) => {
    const x0 = middle(i) - thick / 2;
    const x1 = x0 + thick;
    const base = y(0);
    const end = y(value);
    const r = Math.min(4, thick / 2, Math.abs(base - end));
    const side = end + (value < 0 ? -r : r);
    return `M${x0},${base}V${side}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${side}V${base}Z`;
  };
  const shown = at === null ? undefined : data[at];
  return (
    <ChartFrame
      title={title}
      note={note}
      columns={["", unit]}
      rows={data.map((d) => [d.label, format(d.value)])}
    >
      <Plot
        ref={ref}
        title={title}
        points={data.length}
        at={at}
        onMove={setAt}
        nearest={(px) => Math.floor((px - left) / slot)}
        spoken={shown ? `${shown.label}: ${format(shown.value)}` : ""}
      >
        <svg width={width} height={HEIGHT} className="block" aria-hidden="true">
          <Grid axis={axis} y={y} left={left} right={width} format={format} />
          {width > 0 &&
            data.map((d, i) => (
              <g key={d.label}>
                <path
                  d={column(i, d.value)}
                  fill={COLOR}
                  opacity={at === null || at === i ? 1 : 0.45}
                  className="transition-opacity"
                />
                {i % every === 0 && (
                  <text
                    x={middle(i)}
                    y={HEIGHT - 5}
                    textAnchor="middle"
                    className="fill-ink-3 text-tiny"
                  >
                    {d.label}
                  </text>
                )}
              </g>
            ))}
        </svg>
        {at !== null && shown && (
          <ChartTip
            x={middle(at)}
            y={Math.max(24, y(shown.value))}
            width={width}
            title={shown.label}
            values={[{ value: format(shown.value), color: COLOR }]}
          />
        )}
      </Plot>
    </ChartFrame>
  );
}
