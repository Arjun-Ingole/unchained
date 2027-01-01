import type { ChangeRequest } from "../../lib/types.ts";

/** Stands where a resource would be when a request calls an endpoint of a custom page. */
export const ENDPOINT = "$endpoint";

export type Tab = "you" | "mine" | "others" | "decided";

const waiting = (r: ChangeRequest) => r.status === "pending";

export const TABS: { value: Tab; label: string; has: (r: ChangeRequest, me: string) => boolean }[] =
  [
    { value: "you", label: "Waiting for you", has: (r) => r.canDecide },
    { value: "mine", label: "Yours", has: (r, me) => r.requester.id === me },
    {
      value: "others",
      label: "Waiting for others",
      has: (r, me) => waiting(r) && !r.canDecide && r.requester.id !== me,
    },
    { value: "decided", label: "Decided", has: (r) => !waiting(r) },
  ];

/** The tab to open for a request someone followed a link to. */
export const tabOf = (r: ChangeRequest, me: string): Tab =>
  TABS.find((t) => t.has(r, me))?.value ?? "you";

/** "Mark as paid: INV-2007", or only the name of an endpoint, which has no record. */
export const titleOf = (r: ChangeRequest) =>
  r.resource === ENDPOINT
    ? r.actionLabel
    : r.import
      ? `Import into ${r.resourceLabel}: ${r.title}`
      : r.creates
        ? `New in ${r.resourceLabel}: ${r.title}`
        : `${r.actionLabel}: ${r.title}`;

/** What to select after deciding on one: the next in the list, or else the one before it. */
export function nextAfter(ids: string[], id: string): string | undefined {
  const at = ids.indexOf(id);
  return ids[at + 1] ?? ids[at - 1];
}
