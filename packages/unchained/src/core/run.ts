import type { Tx } from "../db/types.ts";
import type { AuditEvent } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import { human } from "./access.ts";
import type { Actor, Human, Reply } from "./define.ts";
import { AppError } from "./errors.ts";

/** What was done, before it is known how it ended. */
export type Event = Omit<AuditEvent, "kind">;

export interface Job {
  actor: Actor;
  /** What is done, as the audit log describes it. */
  event: Event;
  /** The input with everything sensitive masked. */
  input: AuditEvent["input"];
  /** The request this carries out, and who approved it. */
  approval?: { id: string; by: Human } | undefined;
}
export interface Done<T> {
  result: T;
  /** Added to the "succeeded" entry. */
  outcome?: Pick<AuditEvent, "record" | "changes" | "detail">;
  /** Records the change added elsewhere. Each gets an entry of its own. */
  added?: Required<Pick<AuditEvent, "resource" | "record" | "changes" | "detail">>[];
  /** Entries for other records that were changed too. */
  also?: AuditEvent[];
  /** What to tell the person. Kept with the outcome. */
  reply?: Reply | undefined;
}

const YOURS = "Your access just changed. Reload the page and try again.";
export const taken = () => new AppError("conflict", "This request was already decided.");

/**
 * Whether someone still has exactly the access that everything so far was decided with. Call it
 * after store.people.hold(), which keeps the answer true until the transaction ends.
 */
export async function isCurrent(tx: Tx, store: Store, a: Actor): Promise<boolean> {
  const now =
    a.kind === "human" ? await store.people.find(tx, a.id) : await store.agents.hold(tx, a.id);
  const roles = (x: Actor) => JSON.stringify(human(x).roles.toSorted());
  return !!now && roles(now) === roles(a);
}

/** Logs the attempt and explains it. `who` lost the access. */
export async function accessChanged(store: Store, event: Event, who: Actor, message = YOURS) {
  const detail = "Access changed just before";
  await store.audit.write({ ...event, kind: "denied", detail });
  const agent = "This agent was disconnected, or its owner's access just changed.";
  return new AppError("forbidden", who.kind === "agent" && message === YOURS ? agent : message);
}

/**
 * Makes a change. Access is checked, the request claimed and "started" logged in one transaction,
 * so nothing can start once the log says that access ended. The outcome is logged after the
 * change, because the audit log and your data may be different databases. If the process dies in
 * between, the unmatched "started" entry shows exactly what to check.
 */
export async function run<T>(
  store: Store,
  job: Job,
  work: (base: Event) => Promise<Done<T>>,
): Promise<T> {
  const { approval } = job;
  const base = baseOf(job.event, crypto.randomUUID(), approval);
  await begin(store, job, { ...base, kind: "started", input: job.input });
  const finish = (status: "done" | "failed", events: AuditEvent[], about: object = {}) =>
    approval
      ? store.transaction(async (tx) => {
          await store.proposals.finish(tx, approval.id, status, about);
          await store.audit.append(tx, ...events);
        })
      : store.audit.write(...events);

  let done: Done<T>;
  try {
    done = await work(base);
  } catch (e) {
    const detail = e instanceof AppError ? e.message : "Unexpected error";
    await finish("failed", [{ ...base, kind: "failed", detail }], { note: detail });
    throw e;
  }
  const { events, about } = succeeded(base, done);
  await finish("done", events, about);
  return done.result;
}

export const baseOf = (event: Event, operation: string, approval?: Approved | null): Event => ({
  ...event,
  operation,
  ...(approval
    ? { proposal: approval.id, approvedBy: approval.by.name, approvedById: approval.by.id }
    : {}),
});
interface Approved {
  id: string;
  by: { id: string; name: string };
}

/** What to log, and to save with the request, about a change that worked. */
export function succeeded(base: Event, done: Done<unknown>) {
  const { outcome = {}, added = [], also = [], reply } = done;
  const detail = reply?.message ? { detail: reply.message } : {};
  const made = added.map(({ resource, record }) => ({ resource, record }));
  // Only the change itself answers the request.
  const { proposal: _, ...shared } = base;
  const events: AuditEvent[] = [
    { ...base, ...outcome, ...detail, ...(made.length && { added: made }), kind: "succeeded" },
    ...added.map((a): AuditEvent => ({ ...shared, ...a, action: "create", kind: "succeeded" })),
    ...also,
  ];
  return { events, about: { record: outcome.record, note: reply?.message, link: reply?.link } };
}

/** `also` runs last in the same transaction. If it throws, nothing has started. */
export async function begin(
  store: Store,
  { actor, event, approval }: Job,
  started: AuditEvent,
  also?: (tx: Tx) => Promise<void>,
) {
  const refused = await store.transaction(async (tx) => {
    await store.people.hold(tx);
    if (approval && !(await isCurrent(tx, store, approval.by))) return "approver";
    if (!(await isCurrent(tx, store, actor))) return "actor";
    if (approval && !(await store.proposals.claim(tx, approval.id, approval.by))) return "taken";
    await also?.(tx);
    await store.audit.append(tx, started);
    return null;
  });
  if (!refused) return;
  if (refused === "taken") throw taken();
  if (!approval) throw await accessChanged(store, event, actor);
  // Logged as the approver's attempt, because they are the one who tried something now.
  const { id, name } = approval.by;
  const attempt: Event = {
    ...{ actor: { kind: "human", id, name }, proposal: approval.id },
    ...(event.resource ? { resource: event.resource } : {}),
    ...(event.record ? { record: event.record } : {}),
    ...(event.action ? { action: event.action } : {}),
  };
  if (refused === "approver") throw await accessChanged(store, attempt, approval.by);
  throw new AppError("conflict", "The requester no longer has permission to do this.");
}
