import type { Tx } from "../db/types.ts";
import type { AuditEvent } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { NewProposal } from "../store/proposals.ts";
import type { Actor, Human } from "./define.ts";
import { AppError } from "./errors.ts";
import { accessChanged, isCurrent, taken } from "./run.ts";

const REFUSED = {
  duplicate: "This exact change was already asked for and is still waiting.",
  "too many": "Too many requests are still waiting. Some have to be decided first.",
};

/**
 * Saves a request for someone to decide on, unless it is a copy or there are too many already.
 * The actor is checked in the same transaction, so nothing is saved for an agent that has ended.
 */
export async function submitRequest(
  store: Store,
  actor: Actor,
  p: NewProposal,
  event: AuditEvent,
  /** Saves what belongs to the request, in the same transaction. */
  also?: (tx: Tx, id: string) => Promise<void>,
): Promise<{ status: "pending"; proposal: string }> {
  const saved = await store.transaction(async (tx) => {
    await store.people.hold(tx);
    if (!(await isCurrent(tx, store, actor))) return null;
    const made = await store.proposals.create(tx, p, event);
    if (!("refused" in made)) await also?.(tx, made.id);
    return made;
  });
  if (!saved) throw await accessChanged(store, event, actor);
  if ("refused" in saved) throw new AppError("conflict", REFUSED[saved.refused]);
  return { status: "pending", proposal: saved.id };
}

/** Turns a request down, if the person may still decide at the moment it is saved. */
export async function rejectRequest(
  store: Store,
  h: Human,
  id: string,
  event: Omit<AuditEvent, "kind"> & { reason: string },
): Promise<void> {
  const result = await store.transaction(async (tx) => {
    await store.people.hold(tx);
    if (!(await isCurrent(tx, store, h))) return "changed";
    if (!(await store.proposals.reject(tx, id, h, event.reason))) return "taken";
    await store.audit.append(tx, { ...event, kind: "rejected" });
    return "done";
  });
  if (result === "changed") throw await accessChanged(store, event, h);
  if (result === "taken") throw taken();
}
