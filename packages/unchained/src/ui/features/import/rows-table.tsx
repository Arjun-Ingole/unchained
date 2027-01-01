import { ArrowRight } from "lucide-react";
import { useState } from "react";
import type { ImportedRow } from "../../../core/import-view.ts";
import { Badge, Button, Icon, Link, Table, TableHead, Td, Th, Tr } from "../../components/index.ts";
import type { Column, Resource } from "../../lib/types.ts";
import { Cell, recordPath } from "../records/cell.tsx";

/** Rows drawn at once. A file can have thousands. */
const STEP = 100;

interface Shown extends ImportedRow {
  /** The record changed after the file was checked. */
  stale?: boolean;
}

export const Name = ({ row: x, resource: r }: { row: ImportedRow; resource: Resource }) => {
  const name = x.title || (x.record === null ? "New record" : x.record);
  return x.record === null ? (
    <span className="font-medium">{name}</span>
  ) : (
    <Link
      to={recordPath(r.name, x.record)}
      target="_blank"
      className="rounded-sm font-medium hover:underline"
    >
      {name}
    </Link>
  );
};

/** What one row does to one column: a new value, or the old one and what it becomes. */
function Change({
  row: x,
  column,
  name,
}: {
  row: Shown;
  column: Column | undefined;
  name: string;
}) {
  const change = x.changes[name];
  if (!change) return <span className="sr-only">No change</span>;
  const cell = (side: "from" | "to") => (
    <Cell column={column} value={change[side]} link={x.links[side][name]} />
  );
  if (x.record === null) return cell("to");
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-ink-3">{cell("from")}</span>
      <Icon of={ArrowRight} className="size-3 text-ink-3" />
      <span className="sr-only">becomes</span>
      <span>{cell("to")}</span>
    </span>
  );
}

/** What each row of a file does, before it is imported or while it waits for approval. */
export function RowsTable({
  resource: r,
  fields,
  rows,
}: {
  resource: Resource;
  fields: { name: string; label: string }[];
  rows: Shown[];
}) {
  const [limit, setLimit] = useState(STEP);
  // The name of a new record says it already. A name that changes has a column like the rest.
  const columns = fields.filter((f) =>
    rows.some((x) => f.name in x.changes && (x.record !== null || f.name !== r.title)),
  );
  // When every row does the same, a heading has said so.
  const mixed = new Set(rows.map((x) => !!x.stale || x.record === null)).size > 1;
  return (
    <>
      <div className="overflow-x-auto overscroll-x-contain">
        <Table label="Rows of the file">
          <TableHead>
            <Th align="right" className="w-14">
              Row
            </Th>
            <Th>{r.columns.find((c) => c.name === r.title)?.label ?? "Record"}</Th>
            {mixed && <Th>What happens</Th>}
            {columns.map((f) => (
              <Th key={f.name}>{f.label}</Th>
            ))}
          </TableHead>
          <tbody>
            {rows.slice(0, limit).map((x) => (
              <Tr key={x.row}>
                <Td align="right" className="text-ink-3">
                  {x.row}
                </Td>
                <Td>
                  <Name row={x} resource={r} />
                </Td>
                {mixed && (
                  <Td>
                    {x.stale ? (
                      <Badge tone="warn">Changed since</Badge>
                    ) : x.record === null ? (
                      <Badge tone="good">New</Badge>
                    ) : Object.keys(x.changes).length ? (
                      <Badge tone="accent">Changes</Badge>
                    ) : (
                      <Badge>Stays the same</Badge>
                    )}
                  </Td>
                )}
                {columns.map((f) => (
                  <Td key={f.name}>
                    <Change
                      row={x}
                      name={f.name}
                      column={r.columns.find((c) => c.name === f.name)}
                    />
                  </Td>
                ))}
              </Tr>
            ))}
          </tbody>
        </Table>
      </div>
      <More shown={limit} of={rows.length} onMore={() => setLimit(limit + STEP)} />
    </>
  );
}

export const More = ({ shown, of, onMore }: { shown: number; of: number; onMore: () => void }) =>
  of > shown && (
    <div className="flex items-center gap-3 border-t border-line px-4 py-2.5 text-ink-3">
      Showing {shown.toLocaleString()} of {of.toLocaleString()} rows
      <Button size="sm" onClick={onMore}>
        Show more
      </Button>
    </div>
  );
