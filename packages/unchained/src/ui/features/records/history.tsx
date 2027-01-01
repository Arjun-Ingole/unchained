import { useMemo, useState } from "react";
import { Actor, Button, Changes, FormError, Skeleton, When } from "../../components/index.ts";
import type { AuditEntry, Resource } from "../../lib/types.ts";
import { type ActivityItem, activityOf, sentence } from "./activity.ts";
import { Cell } from "./cell.tsx";
import type { Titles } from "./filters.ts";
import { Added, Given, linkedInput } from "./given.tsx";
import { useTitles } from "./titles.ts";

const FIRST = 8;
/** What the server sends at most. */
const MAX = 50;

/** Keys of other records that the entries mention, so they can be shown by title. */
function linkedIn(items: ActivityItem[], r: Resource) {
  const keys: Record<string, string[]> = {};
  const add = (resource: string, ids: unknown[]) => {
    const found = ids.filter((v) => v != null).map(String);
    if (found.length) keys[resource] = [...new Set([...(keys[resource] ?? []), ...found])];
  };
  for (const item of items) {
    const { action, added = [], changes = {} } = item.entry;
    for (const c of r.columns) {
      if (c.link) add(c.link, [changes[c.name]?.from, changes[c.name]?.to]);
    }
    for (const x of added) add(x.resource, [x.record]);
    if (item.kind === "views") continue;
    for (const [link, id] of linkedInput(r, action, item.given)) add(link, [id]);
  }
  return keys;
}

function Entry({
  item,
  resource: r,
  titles,
}: {
  item: ActivityItem;
  resource: Resource;
  titles: Titles;
}) {
  const { entry: e } = item;
  const views = item.kind === "views";
  const show = (name: string, value: unknown) => {
    const column = r.columns.find((c) => c.name === name);
    const title = column?.link && value != null && titles[column.link]?.[String(value)];
    // A time that moved within one day would otherwise look the same on both sides.
    return title || <Cell column={column} value={value} exact={column?.kind === "datetime"} />;
  };
  const created = e.action === "create" && e.changes;
  return (
    <li>
      <div className="break-words">
        <span className="mr-1.5 align-bottom">
          <Actor actor={e.actor} />
        </span>
        <span className={views ? "text-ink-3" : e.kind === "failed" ? "text-bad" : "text-ink-2"}>
          {sentence(e, r)}
          {views && item.times > 1 && `, ${item.times} times`}
          {e.approvedBy && `, approved by ${e.approvedBy}`}
        </span>
        <span aria-hidden="true" className="mx-1.5 text-ink-3">
          ·
        </span>
        <When at={e.at} />
      </div>
      <div className="pl-[22px]">
        {e.reason && <p className="mt-0.5 break-words text-ink-2">“{e.reason}”</p>}
        {e.detail && !views && <p className="text-ink-3">{e.detail}</p>}
        {created ? (
          <dl className="mt-1.5 space-y-1">
            {Object.entries(created).map(([name, { to }]) => (
              <div key={name} className="flex gap-3">
                <dt className="w-28 shrink-0 break-words text-ink-3">
                  {r.columns.find((c) => c.name === name)?.label ?? name}
                </dt>
                <dd className="min-w-0 flex-1 break-words">{show(name, to)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          e.changes &&
          Object.keys(e.changes).length > 0 && (
            <Changes changes={e.changes} columns={r.columns} show={show} />
          )
        )}
        {item.kind === "entry" && (
          <Given resource={r} action={e.action} given={item.given} titles={titles} />
        )}
        {e.added && <Added records={e.added} titles={titles} />}
      </div>
    </li>
  );
}

/** What happened to a record, newest first. */
export function History({
  entries,
  resource: r,
  error,
}: {
  entries: AuditEntry[] | undefined;
  resource: Resource;
  error: Error | null;
}) {
  const [all, setAll] = useState(false);
  const items = useMemo(() => activityOf(entries ?? []), [entries]);
  const titles = useTitles(linkedIn(items, r));
  if (error) {
    return (
      <div className="mt-2">
        <FormError error={error} />
      </div>
    );
  }
  if (!entries) {
    return (
      <div className="mt-3 space-y-4">
        <Skeleton className="h-3 w-56" />
        <Skeleton className="h-3 w-40" />
      </div>
    );
  }
  if (!items.length) {
    return <p className="mt-1 text-ink-3">Nothing yet. Changes appear here with their reason.</p>;
  }
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <>
      <ol className="mt-3 space-y-4">
        {shown.map((item) => (
          <Entry key={item.entry.seq} item={item} resource={r} titles={titles} />
        ))}
      </ol>
      {items.length > shown.length && (
        <Button size="sm" className="mt-4" onClick={() => setAll(true)}>
          Show {items.length - shown.length} older
        </Button>
      )}
      {all && entries.length >= MAX && (
        <p className="mt-4 text-ink-3">These are the latest {MAX} entries.</p>
      )}
    </>
  );
}
