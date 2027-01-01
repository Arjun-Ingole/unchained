import type { ReactNode } from "react";
import { Actor, Changes, Data, Link, Sheet, Status } from "../../components/index.ts";
import type { AuditEntry, Me } from "../../lib/types.ts";
import { About, actionOf } from "./about.tsx";
import { lookOf } from "./kinds.ts";

/** Seconds and time zone matter here, unlike anywhere else in the app. */
const exact = new Intl.DateTimeFormat(undefined, {
  ...{ day: "numeric", month: "short", year: "numeric" },
  ...{ hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" },
});

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-3">
    <dt className="w-28 shrink-0 text-ink-3">{label}</dt>
    <dd className="min-w-0 flex-1 break-words">{children}</dd>
  </div>
);
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="border-t border-line pt-4">
    <h3 className="mb-2 font-medium">{title}</h3>
    {children}
  </section>
);

/** Everything the log knows about one entry. */
export function EntrySheet({
  entry: e,
  started,
  me,
  onClose,
}: {
  entry: AuditEntry;
  started?: AuditEntry | undefined;
  me: Me;
  onClose: () => void;
}) {
  const look = lookOf(e, e.kind === "started");
  const action = actionOf(e, me);
  const input = e.input ?? started?.input;
  const asked = input && typeof input === "object" ? Object.keys(input) : [];
  // A plain edit asks for exactly what changed. Saying it twice helps nobody.
  const hasInput = asked.some((key) => !(key in (e.changes ?? {})));
  const columns = me.resources.find((r) => r.name === e.resource)?.columns;
  return (
    <Sheet title={action || look.label} description={`Entry ${e.seq}`} onClose={onClose}>
      <div className="space-y-4">
        <dl className="space-y-1.5">
          <Line label="What">
            <Status value={look.like ?? ""} label={look.label} />
          </Line>
          <Line label="Who">
            <Actor actor={e.actor} />
          </Line>
          {e.approvedBy && <Line label="Approved by">{e.approvedBy}</Line>}
          {(e.subject || (e.resource && e.resource !== "$endpoint")) && (
            <Line label="About">
              <About entry={e} me={me} />
            </Line>
          )}
          <Line label="When">{exact.format(new Date(e.at))}</Line>
          {started && <Line label="Started">{exact.format(new Date(started.at))}</Line>}
          {e.detail && <Line label="Details">{e.detail}</Line>}
          {e.proposal && (
            <Line label="Request">
              <Link
                to={`/requests?id=${e.proposal}`}
                className="rounded-sm text-accent hover:underline"
              >
                Open the request
              </Link>
            </Line>
          )}
        </dl>
        {e.kind === "started" && (
          <p className="rounded-md bg-warn-soft px-3 py-2 text-warn">
            This change started, but the log has no outcome for it. Check whether it took effect.
          </p>
        )}
        {e.reason && (
          <Part title="Reason">
            <p className="whitespace-pre-wrap break-words text-ink-2">{e.reason}</p>
          </Part>
        )}
        {e.changes && Object.keys(e.changes).length > 0 && (
          <Part title="What changed">
            <Changes changes={e.changes} columns={columns} />
          </Part>
        )}
        {hasInput && (
          <Part title="What was asked">
            <Data value={input} />
          </Part>
        )}
      </div>
    </Sheet>
  );
}
