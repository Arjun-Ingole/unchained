import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { filterParams } from "../../../core/filters.ts";
import { inSentence } from "../../../core/words.ts";
import {
  BarList,
  Icon,
  LineChart,
  Link,
  NumberStat,
  Table,
  TableHead,
  Td,
  Th,
  Tr,
  Value,
} from "../../components/index.ts";
import { compact, optionLabel, words } from "../../lib/format.ts";
import { go } from "../../lib/router.ts";
import type { Resource, WidgetResult } from "../../lib/types.ts";
import { timeline } from "./series.ts";

type Of<K extends WidgetResult["kind"]> = Extract<WidgetResult, { kind: K }>;
const MAX_BARS = 8;

/** The list with the records behind a widget. */
const listOf = (w: WidgetResult) => {
  const query = new URLSearchParams(filterParams(w.filters ?? {})).toString();
  return `/r/${w.resource}${query ? `?${query}` : ""}`;
};

const labelIn = (r: Resource | undefined, key = "") =>
  r?.columns.find((c) => c.name === key)?.label ?? words(key);

/** What a chart measures, for its second line. */
function noteOf(w: Of<"bar"> | Of<"line">, r: Resource | undefined) {
  const name = (key?: string) => inSentence(labelIn(r, key)).replace(/ ID$/, "");
  const column = name(w.column);
  const measure = {
    count: `Number of ${inSentence(r?.label ?? w.resource)}`,
    // A column is often called "total" itself.
    sum: column.startsWith("total") ? words(column) : `Total ${column}`,
    avg: `Average ${column}`,
    min: `Lowest ${column}`,
    max: `Highest ${column}`,
  }[w.measure as "count"];
  const group = name(w.groupBy);
  if (w.kind !== "line") return `${measure} by ${group}`;
  // Most dates are called what happened then: "customers per week, by date created".
  return `${measure} per ${w.interval}, by ${/\bdate\b/.test(group) ? "" : "date "}${group}`;
}

export const NumberWidget = ({ widget: w }: { widget: Of<"number"> }) => (
  <NumberStat
    label={w.label}
    value={Number(w.value)}
    // An average of nothing isn't zero.
    format={(n) => (w.value === null ? "–" : compact(n))}
    to={listOf(w)}
  />
);

function Bars({ widget: w, resource: r }: { widget: Of<"bar">; resource: Resource | undefined }) {
  const column = r?.columns.find((c) => c.name === w.groupBy);
  const nameOf = (group: string | null) => {
    if (group === null) return "None";
    if (column?.kind === "boolean") return group === "true" ? "Yes" : "No";
    return column?.options ? optionLabel(column, group) : group;
  };
  const hidden = w.rows.length - MAX_BARS;
  return (
    <BarList
      title={w.label}
      note={`${noteOf(w, r)}${hidden > 0 ? `, top ${MAX_BARS}` : ""}`}
      unit={words(w.measure === "count" ? "records" : (w.column ?? ""))}
      data={uniquely(
        w.rows.slice(0, MAX_BARS).map((row) => ({
          label: row.title ?? nameOf(row.group),
          id: row.group,
          value: Number(row.value),
        })),
      )}
    />
  );
}

/** Two vendors can share a name. Charts need to tell them apart, and so do people. */
const uniquely = (bars: { label: string; id: string | null; value: number }[]) =>
  bars.map(({ id, ...bar }, i) =>
    bars.some((other, at) => at !== i && other.label === bar.label)
      ? { ...bar, label: `${bar.label} (${id ?? "none"})` }
      : bar,
  );

function Line({ widget: w, resource: r }: { widget: Of<"line">; resource: Resource | undefined }) {
  const empty = w.measure === "count" || w.measure === "sum" ? 0 : null;
  const { labels, values } = timeline(w.rows, w.interval, empty);
  return (
    <LineChart
      title={w.label}
      note={noteOf(w, r)}
      labels={labels}
      series={[{ name: w.label, values }]}
    />
  );
}

function Rows({ widget: w, resource: r }: { widget: Of<"table">; resource: Resource | undefined }) {
  const columns = w.columns.map((name) => r?.columns.find((c) => c.name === name));
  // A link column holds a key, but shows the name of the record it points to.
  const linked = new Set(w.rows.flatMap((row) => Object.keys(row.links)));
  const align = (name: string, kind?: string) =>
    kind === "number" && !linked.has(name) ? "right" : "left";
  const heading = (name: string, label = words(name)) =>
    linked.has(name) ? label.replace(/ ID$/, "") : label;
  return (
    <section aria-label={w.label} className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 px-4 pb-1">
        <h2 className="font-medium">{w.label}</h2>
        <Link to={listOf(w)} className="rounded-sm text-ink-3 hover:text-ink">
          {w.more ? "Show all" : "Open list"}
        </Link>
      </div>
      {w.rows.length ? (
        <div className="overflow-x-auto">
          <Table label={w.label}>
            <TableHead>
              {w.columns.map((name, i) => (
                <Th key={name} align={align(name, columns[i]?.kind)}>
                  {heading(name, columns[i]?.label)}
                </Th>
              ))}
            </TableHead>
            <tbody>
              {w.rows.map((row) => {
                const to = `/r/${w.resource}/${encodeURIComponent(row.id)}`;
                return (
                  <Tr key={row.id} onOpen={() => go(to)}>
                    {w.columns.map((name, i) => {
                      const text = row.links[name]?.title;
                      const value = text ?? (
                        <Value column={columns[i]} value={row.values[name]} record={row.values} />
                      );
                      return (
                        <Td key={name} align={align(name, columns[i]?.kind)}>
                          {i === 0 ? (
                            <Link to={to} className="rounded-sm font-medium hover:underline">
                              {value}
                            </Link>
                          ) : (
                            value
                          )}
                        </Td>
                      );
                    })}
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      ) : (
        <p className="px-4 py-6 text-ink-3">Nothing here right now.</p>
      )}
    </section>
  );
}

const Failed = ({ widget: w }: { widget: Of<"error"> }) => (
  <section aria-label={w.label}>
    <h2 className="font-medium">{w.label}</h2>
    <p role="alert" className="mt-2 flex gap-2 text-ink-2">
      <Icon of={CircleAlert} className="mt-0.5 size-4 text-bad" />
      {w.message}
    </p>
  </section>
);

/** Any widget except a number, which sits in a row with its neighbours. */
export function Widget(props: {
  widget: Exclude<WidgetResult, { kind: "number" }>;
  resource: Resource | undefined;
}): ReactNode {
  const { widget, resource } = props;
  switch (widget.kind) {
    case "bar":
      return <Bars widget={widget} resource={resource} />;
    case "line":
      return <Line widget={widget} resource={resource} />;
    case "table":
      return <Rows widget={widget} resource={resource} />;
    default:
      return <Failed widget={widget} />;
  }
}
