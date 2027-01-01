import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { type Filters, filterParams } from "../../../core/filters.ts";
import type { Way } from "../../../core/related.ts";
import { BETWEEN } from "../../../core/words.ts";
import { Button, cx, FormError, Link, Skeleton } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useMe } from "../../lib/hooks.ts";
import type { Column, RecordView, Resource } from "../../lib/types.ts";
import { Cell, recordPath } from "./cell.tsx";
import { CreateDialog } from "./create-dialog.tsx";
import { prepare } from "./prepare.ts";

const SHOWN = 5;
type Relation = Resource["related"][number];

/** What tells records apart at a glance: their state, and how much or when. */
function telling(target: Resource, chosen: string[] | undefined): Column[] {
  if (chosen) return chosen.flatMap((name) => target.columns.find((c) => c.name === name) ?? []);
  const open = target.columns.filter(
    (c) => !c.primary && !c.sensitive && !c.link && !target.titleFrom.includes(c.name),
  );
  const kind = (...kinds: Column["kind"][]) => open.find((c) => kinds.includes(c.kind));
  return [kind("enum"), kind("number") ?? kind("date", "datetime")].filter((c) => c !== undefined);
}

/** Starts a new record that belongs to the one on screen. */
function New({ target, filters }: { target: Resource; filters: Filters }) {
  const [open, setOpen] = useState(false);
  const [[column, value] = [], ...more] = Object.entries(filters);
  const { create } = target;
  const fits = create?.fields.some((f) => f.name === column && f.preset === undefined);
  // Without a field for the link, the new record wouldn't be in this list.
  if (!create || !column || typeof value !== "string" || more.length || !fits) return null;
  return (
    <>
      <Button
        size="sm"
        tone="ghost"
        icon={Plus}
        aria-label={`New in ${target.label}`}
        onClick={() => setOpen(true)}
      >
        New
      </Button>
      {open && (
        <CreateDialog
          resource={target}
          create={create}
          given={{ [column]: value }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** The first few records that belong to this one, with the way to all of them. */
function RelatedList({
  relation: r,
  note,
  filters,
  more,
  roomy,
}: {
  relation: Relation;
  /** Which of several lists from the same place this is, or whose records it has. */
  note: string | undefined;
  /** Null if there can't be any. */
  filters: Filters | null;
  more: boolean;
  /** There is a whole page for it. */
  roomy: boolean;
}) {
  const found = useMe()?.resources.find((x) => x.name === r.resource);
  const target = useMemo(() => found && prepare(found), [found]);
  const query = new URLSearchParams(filterParams(filters ?? {})).toString();
  const rows = useQuery({
    queryKey: ["records", r.resource, "list", query],
    queryFn: () => api<{ rows: RecordView[] }>(`r/${r.resource}?${query}`),
    enabled: !!filters,
  });
  const total = useQuery({
    queryKey: ["records", r.resource, "count", query],
    queryFn: () => api<{ count: number; more: boolean }>(`count/${r.resource}?${query}`),
    enabled: !!filters,
  });
  if (!target) return null;
  const extras = telling(target, r.columns);
  const otherSide = (row: RecordView) =>
    Object.entries(row.links)
      .filter(([column]) => column !== r.column)
      .map(([, link]) => link.title)
      .join(", ");
  // The page says already whose records these are, so only the rest of the title is of use.
  const called = (row: RecordView) => {
    const column = r.column ?? "";
    if (!target.titleFrom.includes(column)) return row.title;
    const own = row.links[column]?.title;
    const rest = row.title.split(BETWEEN).filter((part) => part !== own);
    return rest.join(BETWEEN) || otherSide(row) || row.title;
  };
  const n = filters ? total.data : { count: 0, more: false };
  return (
    <section>
      <div className="flex min-h-control-sm items-center gap-2">
        <h3 className="min-w-0 truncate font-medium">
          {r.label}
          {note && <span className="font-normal text-ink-3"> · {note}</span>}
        </h3>
        {n && (
          <span className="tabular-nums text-ink-3">
            {n.count}
            {(n.more || more) && "+"}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {!!n && n.count > SHOWN && (
            <Link
              to={`/r/${r.resource}?${query}`}
              className="rounded-sm px-2 text-ink-2 hover:text-ink hover:underline"
            >
              View all
            </Link>
          )}
          {filters && <New target={target} filters={filters} />}
        </span>
      </div>
      {rows.error ? (
        <div className="mt-2">
          <FormError error={rows.error} />
        </div>
      ) : filters && !rows.data ? (
        <div className="mt-3 space-y-4">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-40" />
        </div>
      ) : !rows.data?.rows.length ? (
        <p className="mt-1 text-ink-3">None</p>
      ) : (
        <ul className="-mx-2 mt-1">
          {rows.data.rows.slice(0, SHOWN).map((row) => (
            <li key={row.id}>
              <Link
                to={recordPath(r.resource, row.id)}
                className="flex min-h-control items-center gap-3 rounded-md px-2 hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate">{called(row)}</span>
                {extras.map((c, i) => (
                  <span
                    key={c.name}
                    title={c.label}
                    className={cx(
                      "shrink-0 truncate text-ink-2",
                      WIDTH[c.kind] ?? "max-w-28",
                      c.kind === "datetime" && roomy && "sm:w-40",
                      // A phone has room for two.
                      i > 1 && "max-sm:hidden",
                    )}
                  >
                    <Extra column={c} row={row} exact={roomy} />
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
/** So that the same column lines up in every row. */
const WIDTH: Partial<Record<Column["kind"], string>> = {
  enum: "w-24",
  number: "w-20 text-right",
  date: "w-24 text-right",
  datetime: "w-24 text-right",
};

/** Beside a list, and on a phone, a day is enough. */
function Extra({ column, row, exact }: { column: Column; row: RecordView; exact: boolean }) {
  const cell = { column, value: row.values[column.name], record: row.values };
  if (column.kind !== "datetime" || !exact) return <Cell {...cell} />;
  return (
    <>
      <span className="max-sm:hidden">
        <Cell {...cell} exact />
      </span>
      <span className="sm:hidden">
        <Cell {...cell} />
      </span>
    </>
  );
}

/** Everything that belongs to a record, in lists. */
export function Related({
  resource: r,
  id,
  links,
  roomy,
}: {
  resource: Resource;
  id: string;
  roomy: boolean;
  links: RecordView["links"];
}) {
  const far = r.related.some((x) => x.at !== undefined);
  const ways = useQuery({
    queryKey: ["record", r.name, id, "related"],
    queryFn: () => api<(Way | null)[]>(`r/${r.name}/${encodeURIComponent(id)}/related`),
    enabled: far,
  });
  return (
    <>
      {ways.error && <FormError error={ways.error} />}
      {r.related.map((x) => {
        const way =
          x.at === undefined
            ? { filters: { [x.column ?? ""]: id }, more: false }
            : ways.data?.[x.at];
        if (!way) return null;
        // Two links from the same place, such as "buyer" and "seller", need telling apart.
        const several = r.related.filter((y) => y.column && y.resource === x.resource).length > 1;
        const note = x.through ? links[x.through]?.title : several ? x.columnLabel : undefined;
        return (
          <RelatedList
            key={`${x.resource} ${x.column ?? x.at}`}
            relation={x}
            roomy={roomy}
            note={note}
            {...way}
          />
        );
      })}
    </>
  );
}
