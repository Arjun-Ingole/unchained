import { useInfiniteQuery } from "@tanstack/react-query";
import { Download, ScrollText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import {
  Actor,
  Button,
  Empty,
  PageBody,
  PageHeader,
  Problem,
  SkeletonRows,
  Status,
  Table,
  TableHead,
  Td,
  Th,
  Tr,
  When,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { useAddress } from "../../lib/hooks.ts";
import type { AuditEntry, Me } from "../../lib/types.ts";
import { About, actionOf } from "./about.tsx";
import { EntrySheet } from "./entry-sheet.tsx";
import { ExportDialog } from "./export-dialog.tsx";
import { AuditFilters, queryOf } from "./filters.tsx";
import { foldPairs, lookOf } from "./kinds.ts";
import { VerifyDialog } from "./verify-dialog.tsx";

/** How many entries the server sends at once. */
const PAGE = 100;

const Row = ({ entry: e, me, onOpen }: { entry: AuditEntry; me: Me; onOpen: () => void }) => {
  const look = lookOf(e, e.kind === "started");
  const action = actionOf(e, me);
  const hasThing = !!e.subject || (!!e.resource && e.resource !== "$endpoint");
  const about = (
    <>
      {action}
      {action && hasThing && <span className="text-ink-3">, </span>}
      <span className={action ? "text-ink-2" : undefined}>
        <About entry={e} me={me} />
      </span>
    </>
  );
  return (
    <Tr onOpen={onOpen}>
      <Td className="w-40">
        <button
          type="button"
          onClick={onOpen}
          className="rounded-sm text-left hover:underline"
          aria-label={`${look.label}${action ? `, ${action}` : ""}, show details`}
        >
          <Status value={look.like ?? ""} label={look.label} />
        </button>
      </Td>
      <Td className="max-md:w-full max-md:max-w-0 max-md:py-1.5">
        <Actor actor={e.actor} />
        {/* Phones have no room for a column of its own. */}
        {(action || hasThing) && (
          <span className="block truncate text-small md:hidden">{about}</span>
        )}
      </Td>
      <Td className="max-md:hidden">{about}</Td>
      <Td className="w-full max-w-0 text-ink-2 max-lg:hidden">{e.reason ?? e.detail}</Td>
      <Td align="right" className="text-ink-3">
        <When at={e.at} />
      </Td>
    </Tr>
  );
};

export function AuditPage({ me }: { me: Me }) {
  const [params, setParams] = useAddress();
  const [dialog, setDialog] = useState<"verify" | "export" | null>(null);
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const query = queryOf(params);
  const q = useInfiniteQuery({
    queryKey: ["audit", "list", query.toString()],
    queryFn: ({ pageParam }) => {
      const page = new URLSearchParams(query);
      if (pageParam) page.set("before", String(pageParam));
      return api<AuditEntry[]>(`audit?${page}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length < PAGE ? undefined : last.at(-1)?.seq),
  });
  const rows = foldPairs(q.data?.pages.flat() ?? []);
  const open = rows.find((r) => r.entry.seq === openSeq);
  return (
    <>
      <PageHeader
        title="Audit log"
        actions={
          <>
            <Button icon={ShieldCheck} onClick={() => setDialog("verify")}>
              Verify
            </Button>
            <Button icon={Download} onClick={() => setDialog("export")}>
              Export
            </Button>
          </>
        }
      />
      <AuditFilters params={params} onChange={setParams} />
      <PageBody>
        {q.data ? (
          rows.length ? (
            <>
              <Table label="Audit log">
                <TableHead>
                  <Th>What</Th>
                  <Th>Who</Th>
                  <Th className="max-md:hidden">About</Th>
                  <Th className="max-lg:hidden">Reason or details</Th>
                  <Th align="right">When</Th>
                </TableHead>
                <tbody>
                  {rows.map(({ entry }) => (
                    <Row
                      key={entry.seq}
                      entry={entry}
                      me={me}
                      onOpen={() => setOpenSeq(entry.seq)}
                    />
                  ))}
                </tbody>
              </Table>
              <div className="flex justify-center px-4 py-4 text-ink-3">
                {q.hasNextPage ? (
                  <Button loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
                    Load older entries
                  </Button>
                ) : (
                  "That's everything"
                )}
              </div>
            </>
          ) : (
            <Empty icon={ScrollText} title={query.size ? "No matching entries" : "No entries yet"}>
              {query.size
                ? "Change or clear the filters to see more."
                : "Every change, request and sign-in is recorded here."}
            </Empty>
          )
        ) : q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : (
          <SkeletonRows />
        )}
      </PageBody>
      {open && (
        <EntrySheet
          entry={open.entry}
          started={open.started}
          me={me}
          onClose={() => setOpenSeq(null)}
        />
      )}
      {dialog === "verify" && <VerifyDialog onClose={() => setDialog(null)} />}
      {dialog === "export" && <ExportDialog query={query} onClose={() => setDialog(null)} />}
    </>
  );
}
