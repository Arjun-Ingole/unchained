import { Lock } from "lucide-react";
import { cx, Icon, Link, Tooltip, Value } from "../../components/index.ts";
import type { Column, Links, RecordView, Resource } from "../../lib/types.ts";

/** What the server sends instead of a value this person may not see. */
export const isMasked = (c: Column | undefined, value: unknown) =>
  !!c?.sensitive && typeof value === "string" && value.startsWith("••");

/** Where a record lives. */
export const recordPath = (resource: string, id: string) =>
  `/r/${resource}/${encodeURIComponent(id)}`;

/** What a record is called. A row that joins two tables may only have a link to go by. */
export const titleOf = (r: Resource, row: RecordView) =>
  row.links[r.title]?.title ?? String(row.values[r.title] ?? row.id);

/** A value from a record. A linked record is shown by its title, and a hidden one says so. */
export function Cell({
  column: c,
  value,
  link,
  record,
  exact = false,
  hidden = "You don't have access to this value",
}: {
  column: Column | undefined;
  value: unknown;
  link?: Links[string] | undefined;
  /** The record's other values, for a currency in a column of its own. */
  record?: Record<string, unknown> | undefined;
  exact?: boolean;
  /** Why a sensitive value isn't shown here. */
  hidden?: string;
}) {
  if (link) {
    return (
      <Link
        to={recordPath(link.resource, link.id)}
        className={cx(
          "rounded-sm decoration-1 underline-offset-[3px] hover:text-ink hover:underline",
          // A whole column of underlines would be all you see of a table.
          exact && "underline decoration-line-strong hover:decoration-ink-3",
        )}
      >
        {link.title}
      </Link>
    );
  }
  if (isMasked(c, value)) {
    if (!exact) return <span className="text-ink-3">{String(value)}</span>;
    return (
      <Tooltip label={hidden}>
        <span className="inline-flex items-center gap-1.5 text-ink-3">
          <Icon of={Lock} className="size-3" /> Hidden
        </span>
      </Tooltip>
    );
  }
  if (exact && c?.kind === "json" && value != null) {
    return (
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-canvas px-2.5 py-2 font-mono text-small">
        {JSON.stringify(value, null, 2)}
      </pre>
    );
  }
  return <Value column={c} value={value} record={record} exact={exact} />;
}
