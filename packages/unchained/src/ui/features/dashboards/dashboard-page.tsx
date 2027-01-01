import { useQuery } from "@tanstack/react-query";
import { ChartNoAxesColumn, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import {
  cx,
  Empty,
  IconButton,
  PageBody,
  PageHeader,
  Problem,
  Skeleton,
  When,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import type { DashboardResult, Me, WidgetResult } from "../../lib/types.ts";
import { NumberWidget, Widget } from "./widget.tsx";

type Numbers = Extract<WidgetResult, { kind: "number" }>;
type Other = Exclude<WidgetResult, { kind: "number" }>;
type Row = { kind: "numbers"; widgets: Numbers[] } | { kind: "charts" | "wide"; widgets: Other[] };

/** Numbers next to each other share a row, charts go side by side, and tables get the width. */
function rowsOf(widgets: WidgetResult[]): Row[] {
  const rows: Row[] = [];
  for (const w of widgets) {
    const last = rows.at(-1);
    if (w.kind === "number") {
      if (last?.kind === "numbers") last.widgets.push(w);
      else rows.push({ kind: "numbers", widgets: [w] });
    } else if (w.kind !== "table" && last?.kind === "charts" && last.widgets.length < 2) {
      last.widgets.push(w);
    } else rows.push({ kind: w.kind === "table" ? "wide" : "charts", widgets: [w] });
  }
  return rows;
}

const Numbers = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-2 gap-x-6 gap-y-5 border-b border-line px-4 py-5 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
    {children}
  </div>
);

const Loading = () => (
  <div role="status">
    <span className="sr-only">Loading</span>
    <Numbers>
      {["a", "b", "c"].map((key) => (
        <div key={key} className="space-y-3 py-0.5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-6 w-16" />
        </div>
      ))}
    </Numbers>
    <div className="grid lg:grid-cols-2">
      {["a", "b"].map((key) => (
        <div key={key} className="space-y-4 border-b border-line px-4 py-5">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-48 w-full" />
        </div>
      ))}
    </div>
  </div>
);

const WidgetRow = ({ row, me }: { row: Row; me: Me }) => {
  if (row.kind === "numbers") {
    return (
      <Numbers>
        {row.widgets.map((w) => (
          <NumberWidget key={w.label} widget={w} />
        ))}
      </Numbers>
    );
  }
  const two = row.widgets.length > 1;
  return (
    <div
      className={cx(
        "grid border-b border-line last:border-0",
        two && "divide-line max-lg:divide-y lg:grid-cols-2 lg:divide-x",
      )}
    >
      {row.widgets.map((w) => (
        <div key={w.label} className={cx("min-w-0 py-5", row.kind === "charts" && "px-4")}>
          <Widget widget={w} resource={me.resources.find((r) => r.name === w.resource)} />
        </div>
      ))}
    </div>
  );
};

export function DashboardPage({ name, title, me }: { name: string; title: string; me: Me }) {
  const q = useQuery({
    queryKey: ["dashboard", name],
    queryFn: () => api<DashboardResult>(`dashboards/${encodeURIComponent(name)}`),
    refetchInterval: 60_000,
  });
  return (
    <>
      <PageHeader
        title={title}
        actions={
          q.data && (
            <>
              <span className="text-small max-sm:hidden">
                <span className="text-ink-3">Updated </span>
                <When at={q.data.at} />
              </span>
              <IconButton
                label="Refresh"
                icon={RefreshCw}
                loading={q.isFetching}
                onClick={() => q.refetch()}
              />
            </>
          )
        }
      />
      <PageBody>
        {q.data ? (
          q.data.widgets.length ? (
            rowsOf(q.data.widgets).map((row) => (
              <WidgetRow key={row.widgets[0]?.label} row={row} me={me} />
            ))
          ) : (
            <Empty icon={ChartNoAxesColumn} title="Nothing to show">
              You don't have access to the data on this dashboard.
            </Empty>
          )
        ) : q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : (
          <Loading />
        )}
      </PageBody>
    </>
  );
}
