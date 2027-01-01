import { useMutation, useQuery } from "@tanstack/react-query";
import { Eye, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import type { ImportRequests } from "../../../core/import-requests.ts";
import { Button, FormError, Icon, Problem, SkeletonRows } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { count } from "../../lib/format.ts";
import type { ChangeRequest, Resource } from "../../lib/types.ts";
import { RowsTable } from "../import/rows-table.tsx";
import { prepare } from "../records/prepare.ts";

type Page = Awaited<ReturnType<ImportRequests["rows"]>>;
/** By column, then by row. */
type Seen = Record<string, Record<string, unknown>>;
const PAGE = 100;

/** Every record a file would add or change, for whoever decides about it. */
export function ImportDetails({
  request: r,
  resource: given,
}: {
  request: ChangeRequest;
  resource: Resource;
}) {
  const resource = useMemo(() => prepare(given), [given]);
  const [offset, setOffset] = useState(0);
  // Kept here only, so the values are gone as soon as this request is closed.
  const [seen, setSeen] = useState<Seen | null>(null);
  const q = useQuery({
    queryKey: ["requests", r.id, "rows", r.status, offset],
    queryFn: () => api<Page>(`requests/${r.id}/rows?offset=${offset}`),
  });
  const reveal = useMutation({
    mutationFn: async () => setSeen(await api<Seen>(`requests/${r.id}/reveal`, "POST")),
  });
  if (q.error) return <Problem error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <SkeletonRows />;
  const { rows, columns, total, stale } = q.data;
  const shown = rows.map((x) => ({
    ...x,
    changes: Object.fromEntries(
      Object.entries(x.changes).map(([name, c]) => {
        const value = seen?.[name]?.[x.row];
        return [name, value === undefined ? c : { ...c, to: value }];
      }),
    ),
  }));
  return (
    <section>
      {stale > 0 && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2">
          <Icon of={TriangleAlert} className="mt-0.5 size-4 text-warn" />
          {count(stale, "record")} changed after this was asked, so approving it won't work. Reject
          it, so they can check the file again.
        </p>
      )}
      <div className="mb-1.5 flex flex-wrap items-center gap-3">
        <h3 className="mr-auto font-medium">
          {count(total, "record")}
          {r.import?.file && <span className="font-normal text-ink-3"> from {r.import.file}</span>}
        </h3>
        {r.canReveal && !seen && (
          <Button
            size="sm"
            icon={Eye}
            loading={reveal.isPending}
            onClick={() => reveal.mutate()}
            title="Looking is noted in the audit log"
          >
            Show hidden values
          </Button>
        )}
      </div>
      <FormError error={reveal.error} />
      <div className="overflow-hidden rounded-lg border border-line">
        <RowsTable
          key={offset}
          resource={resource}
          fields={columns.map((c) => ({
            ...c,
            label: resource.columns.find((x) => x.name === c.name)?.label ?? c.label,
          }))}
          rows={shown}
        />
      </div>
      {total > PAGE && (
        <div className="mt-2 flex items-center gap-1 text-ink-3">
          <span className="mr-auto tabular-nums">
            {offset + 1}–{offset + rows.length} of {total.toLocaleString()}
          </span>
          <Button tone="ghost" disabled={!offset} onClick={() => setOffset(offset - PAGE)}>
            Previous
          </Button>
          <Button
            tone="ghost"
            disabled={offset + PAGE >= total}
            onClick={() => setOffset(offset + PAGE)}
          >
            Next
          </Button>
        </div>
      )}
      <p className="mt-2 text-ink-3">Either all of them are saved, or none.</p>
    </section>
  );
}
