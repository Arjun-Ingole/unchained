import { useQuery } from "@tanstack/react-query";
import { FormError, Link, Skeleton } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useMe } from "../../lib/hooks.ts";
import type { RecordView, Resource } from "../../lib/types.ts";
import { Cell, recordPath, titleOf } from "./cell.tsx";

const SHOWN = 5;
type Relation = Resource["related"][number];

/** The first few records that point to this one, with the way to all of them. */
function RelatedList({
  relation: r,
  id,
  named,
}: {
  relation: Relation;
  id: string;
  named: boolean;
}) {
  const target = useMe()?.resources.find((x) => x.name === r.resource);
  const query = new URLSearchParams({ [`f.${r.column}`]: id }).toString();
  const rows = useQuery({
    queryKey: ["records", r.resource, "list", query],
    queryFn: () => api<{ rows: RecordView[] }>(`r/${r.resource}?${query}`),
  });
  const total = useQuery({
    queryKey: ["records", r.resource, "count", query],
    queryFn: () => api<{ count: number; more: boolean }>(`count/${r.resource}?${query}`),
  });
  if (!target) return null;
  const all = `/r/${r.resource}?${query}`;
  // What tells records apart at a glance: their state, and how much or when.
  const open = target.columns.filter(
    (c) => !c.primary && !c.sensitive && !c.link && c.name !== target.title,
  );
  const extras = [
    open.find((c) => c.kind === "enum"),
    open.find((c) => c.kind === "number") ?? open.find((c) => c.kind === "date"),
  ].filter((c) => c !== undefined);
  // Rows that join this record to others are about those others.
  const otherSide = (row: RecordView) =>
    Object.entries(row.links)
      .filter(([column]) => column !== r.column)
      .map(([, link]) => link.title)
      .join(", ");
  const n = total.data;
  return (
    <section>
      <div className="flex items-baseline gap-2">
        <h3 className="font-medium">
          {r.label}
          {named && ` (${r.columnLabel})`}
        </h3>
        {n && (
          <span className="tabular-nums text-ink-3">
            {n.count}
            {n.more && "+"}
          </span>
        )}
        {!!n && n.count > SHOWN && (
          <Link to={all} className="ml-auto rounded-sm text-ink-2 hover:text-ink hover:underline">
            View all
          </Link>
        )}
      </div>
      {rows.error ? (
        <div className="mt-2">
          <FormError error={rows.error} />
        </div>
      ) : !rows.data ? (
        <div className="mt-3 space-y-4">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-40" />
        </div>
      ) : !rows.data.rows.length ? (
        <p className="mt-1 text-ink-3">None</p>
      ) : (
        <ul className="-mx-2 mt-1">
          {rows.data.rows.slice(0, SHOWN).map((row) => (
            <li key={row.id}>
              <Link
                to={recordPath(r.resource, row.id)}
                className="flex min-h-control items-center gap-3 rounded-md px-2 hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate">
                  {(r.column === target.title && otherSide(row)) || titleOf(target, row)}
                </span>
                {extras.map((c) => (
                  <span
                    key={c.name}
                    className={`truncate text-ink-2 ${c.kind === "enum" ? "w-24" : "w-32 text-right"}`}
                  >
                    <Cell column={c} value={row.values[c.name]} record={row.values} />
                  </span>
                ))}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export const Related = ({ resource: r, id }: { resource: Resource; id: string }) =>
  r.related.map((x) => (
    <RelatedList
      key={`${x.resource} ${x.column}`}
      relation={x}
      id={id}
      // Two links from the same place, such as "buyer" and "seller", need telling apart.
      named={r.related.filter((y) => y.resource === x.resource).length > 1}
    />
  ));
