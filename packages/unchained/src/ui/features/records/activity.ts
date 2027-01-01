import { words } from "../../lib/format.ts";
import type { AuditEntry, Resource } from "../../lib/types.ts";

export type ActivityItem =
  | { kind: "views"; entry: AuditEntry; times: number }
  /** `given` is what the action was told and its changes don't say already. */
  | { kind: "entry"; entry: AuditEntry; given: Record<string, unknown> };

const same = (a: unknown, b: unknown) =>
  typeof a === "object" || typeof b === "object"
    ? JSON.stringify(a) === JSON.stringify(b)
    : String(a) === String(b);

/** An outcome is logged without what was asked, because the entry for its start has that. */
function givenTo(entry: AuditEntry, started: AuditEntry | undefined): Record<string, unknown> {
  const input = entry.input ?? started?.input;
  if (!input || typeof input !== "object") return {};
  const plain = entry.action === "create" || entry.action === "edit";
  // Their changes say all of it, also where the database writes a value its own way.
  if (plain && entry.kind === "succeeded") return {};
  const { changes = {} } = entry;
  return Object.fromEntries(
    Object.entries(input).filter(
      ([k, v]) => !(k in changes) || !(String(v).startsWith("••") || same(changes[k]?.to, v)),
    ),
  );
}

/**
 * The history as people read it, newest first. Views between two changes become one line per
 * person, and "started" is left out once its outcome is known.
 */
export function activityOf(entries: AuditEntry[]): ActivityItem[] {
  const finished = new Set(entries.filter((e) => e.kind !== "started").map((e) => e.operation));
  const starts = new Map(
    entries.filter((e) => e.kind === "started").map((e) => [e.operation, e] as const),
  );
  const items: ActivityItem[] = [];
  let views = new Map<string, ActivityItem & { kind: "views" }>();
  for (const entry of entries) {
    if (entry.kind === "started" && finished.has(entry.operation)) continue;
    if (entry.kind !== "read") {
      views = new Map();
      const given = givenTo(entry, entry.operation ? starts.get(entry.operation) : undefined);
      items.push({ kind: "entry", entry, given });
      continue;
    }
    const who = `${entry.actor.kind} ${entry.actor.id} ${entry.detail ?? ""}`;
    const seen = views.get(who);
    if (seen) seen.times++;
    else {
      const item = { kind: "views" as const, entry, times: 1 };
      views.set(who, item);
      items.push(item);
    }
  }
  return items;
}

const actionName = (key: string | undefined, r: Resource) =>
  r.actions.find((a) => a.key === key)?.label ?? words(key ?? "a change");

/** What someone did, to follow their name: "edited this". */
export function sentence(e: AuditEntry, r: Resource): string {
  const name = `“${actionName(e.action, r)}”`;
  const creating = e.action === "create";
  switch (e.kind) {
    case "read":
      // The server writes "Saw Bank account" when sensitive values were shown.
      return e.detail?.startsWith("Saw ")
        ? `viewed this and saw ${e.detail.slice(4)}`
        : "viewed this";
    case "succeeded":
      if (creating) return "created this";
      if (e.action === "edit") return "edited this";
      return e.action === "archive" ? "archived this" : `ran ${name}`;
    case "proposed":
      return creating ? "asked to create this" : `asked for ${name}`;
    case "rejected":
      return `rejected ${name}`;
    case "failed":
      return `tried ${name}, but it failed`;
    case "unknown":
      return `tried ${name}, and the outcome is unknown`;
    case "denied":
      return `wasn't allowed to use ${name}`;
    case "started":
      return `started ${name}, and the outcome is unknown`;
    default:
      return words(e.kind).toLowerCase();
  }
}
