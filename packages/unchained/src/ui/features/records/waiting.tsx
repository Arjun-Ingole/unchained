import { Clock } from "lucide-react";
import { Icon, Link, When } from "../../components/index.ts";
import type { ChangeRequest } from "../../lib/types.ts";
import { useRequests } from "../requests/use-requests.ts";

/** Changes to this record that someone still has to decide on. */
export function Waiting({ resource, id }: { resource: string; id: string }) {
  const requests = useRequests().data?.filter(
    (x) => x.status === "pending" && x.resource === resource && x.record === id,
  );
  if (!requests?.length) return null;
  const who = (x: ChangeRequest) => x.agent?.name ?? x.requester.name;
  return (
    <ul aria-label="Waiting requests" className="mt-4 space-y-px overflow-hidden rounded-lg">
      {requests.map((x) => (
        <li key={x.id}>
          <Link
            to={`/requests?id=${x.id}`}
            className="group flex items-start gap-2 bg-warn-soft px-3 py-2"
          >
            <Icon of={Clock} className="mt-0.5 size-4 text-warn" />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{x.actionLabel}</span> is waiting for approval
              <span className="block text-ink-2">
                Asked by {who(x)} <When at={x.createdAt} />
              </span>
            </span>
            <span className="font-medium group-hover:underline">
              {x.canDecide ? "Review" : "View"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
