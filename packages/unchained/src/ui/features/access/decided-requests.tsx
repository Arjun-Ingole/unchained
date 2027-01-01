import { Status, When } from "../../components/index.ts";
import { words } from "../../lib/format.ts";
import { hoursText } from "./duration.ts";
import type { AccessRequest } from "./use-access.ts";

/** Requests that are closed, newest first, with the reason given for each decision. */
export const DecidedRequests = ({
  requests,
  showPerson = false,
}: {
  requests: AccessRequest[];
  showPerson?: boolean;
}) =>
  requests.length > 0 && (
    <section className="mt-8">
      <h2 className="text-ink-3">Decided</h2>
      <ul>
        {requests.map((r) => (
          <li key={r.id} className="border-b border-line/60 py-2.5">
            <div className="flex flex-wrap items-center gap-x-3">
              <Status value={r.status} />
              <span>
                <span className="font-medium">
                  {showPerson && `${r.person.name}: `}
                  {words(r.role)}
                </span>{" "}
                <span className="text-ink-2">{hoursText(r.hours)}</span>
              </span>
              <span className="text-ink-3 max-sm:w-full sm:ml-auto">
                {r.status !== "cancelled" && r.decidedBy && `${r.decidedBy}, `}
                <When at={r.decidedAt ?? r.createdAt} />
              </span>
            </div>
            {r.note && <p className="mt-0.5 break-words text-ink-2">{r.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
