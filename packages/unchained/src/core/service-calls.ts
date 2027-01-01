import { type AuditEvent, auditActor } from "../store/audit.ts";
import type { Call, NewCall, Sent } from "../store/calls.ts";
import type { Store } from "../store/index.ts";
import type { Human } from "./define.ts";
import { AppError } from "./errors.ts";
import { baseOf, begin, type Done, type Event, type Job, succeeded } from "./run.ts";
import { ServiceError } from "./service.ts";

const SECONDS = 20;
/** Shorter than calls.ts waits before it calls a server lost. */
export const MAX_SECONDS = 60;

/** How long it stays true that a call may still be sent. Far less than until it counts as lost. */
const FRESH_MS = 30_000;

/** How one kind of change calls a service and saves the result. */
export interface Plan<T> {
  seconds?: number | undefined;
  retryHours?: number | undefined;
  send: (sent: Sent, key: string, signal: AbortSignal) => Promise<unknown>;
  save: (sent: Sent, answer: unknown, base: Event) => Promise<Done<T>>;
}
/** One try of a call. */
interface Try {
  id: string;
  attempt: number;
  base: Event;
  sent: Sent;
}

export const BUSY =
  "An earlier change to this is still running, or nobody knows how it ended. Settle that one first.";
const MAYBE = "It may or may not have been done.";
const LOST = "The server stopped before the answer arrived.";
const NOT_SAVED = "It was done, but the result couldn't be saved here.";
/** Undoes what a transaction did so far, because someone else was first. */
class Late extends Error {}
const ignoreLate = (e: unknown) => {
  if (!(e instanceof Late)) throw e;
};

/**
 * Changes that happen in another service. A transaction can't undo those, so the work is cut in
 * steps, and each step is saved before the next one starts:
 *
 * 1. Access is checked, the slot taken and "started" logged. Nobody else can start the same now.
 * 2. `check` runs in a short transaction. What will be sent is saved.
 * 3. If nobody took over in the meantime: the call, outside any transaction, always with the same key.
 * 4. The answer is saved, encrypted.
 * 5. `run` changes your database.
 * 6. The outcome is logged and the slot freed.
 *
 * Whatever stops this halfway leaves the slot taken and the outcome "unknown", until someone tries
 * again with the same key or says what they found out.
 */
export class ServiceCalls {
  constructor(private store: Store) {}

  async start<T>(
    job: Job,
    hold: Pick<NewCall, "slot" | "target">,
    prepare: () => Promise<Sent>,
    plan: Plan<T>,
  ): Promise<T> {
    const id = crypto.randomUUID();
    const base = baseOf(job.event, id, job.approval);
    const { resource = "", record = "", action = "", reason = "", actor } = job.event;
    const by = job.approval && { id: job.approval.by.id, name: job.approval.by.name };
    const approval = job.approval && by ? { id: job.approval.id, by } : null;
    const call: NewCall = { ...hold, id, resource, record, action, reason, actor, approval };
    await begin(this.store, job, { ...base, kind: "started", input: job.input }, async (tx) => {
      if (!(await this.store.calls.reserve(tx, call))) throw new AppError("conflict", BUSY);
    });
    let sent: Sent;
    try {
      const fresh = await prepare();
      // As it will be read back, so trying again sends the same.
      sent = { ...(JSON.parse(JSON.stringify(fresh)) as Sent), input: fresh.input };
      if (!(await this.store.calls.sending(call, sent))) {
        throw new AppError("conflict", "This took too long to start. Nothing was sent.");
      }
    } catch (e) {
      await this.failed(base, e instanceof AppError ? e.message : "Unexpected error");
      throw e;
    }
    return this.send({ id, attempt: 1, base, sent }, call, plan);
  }

  /** Tries a call with an unknown outcome again, or only saves its answer if it has one. */
  async retry<T>(h: Human, call: Call, plan: Plan<T>): Promise<T> {
    const { id, sent, resource, record, action, reason } = call;
    if (!sent) throw new AppError("conflict", "What was sent can't be read any more.");
    const actor = auditActor(h);
    const base = baseOf({ actor, resource, record, action, reason }, id, call.approval);
    const detail = call.answered ? "Saves the result again" : "Tries again with the same key";
    let attempt = 0;
    await begin(
      this.store,
      { actor: h, event: base, input: {} },
      { ...base, kind: "started", detail },
      async (tx) => {
        if (call.approval) await this.store.proposals.resume(tx, call.approval.id);
        const next = await this.store.calls.retry(tx, id, actor, plan.retryHours ?? 0);
        if (next === null) throw new AppError("conflict", "This can't be tried again any more.");
        attempt = next;
      },
    );
    const t = { id, attempt, base, sent };
    return call.answered ? this.save(t, call.answer, plan) : this.send(t, call, plan);
  }

  private async send<T>(t: Try, call: NewCall, plan: Plan<T>): Promise<T> {
    await this.mayStillSend(t);
    // Nothing may be awaited from here until the service is called.
    let answer: unknown;
    try {
      const seconds = plan.seconds ?? SECONDS;
      const returned = await within(seconds, (signal) => plan.send(t.sent, t.id, signal));
      answer = JSON.parse(JSON.stringify(returned ?? null));
    } catch (e) {
      // Being refused now says nothing about what happened to an earlier try.
      const refused = e instanceof AppError;
      if (refused && t.attempt === 1) {
        await this.failed(t.base, e.message);
        throw e;
      }
      if (!refused && !(e instanceof ServiceError)) logCarefully(t.id, e);
      const why = refused ? `Trying again was refused: ${e.message}` : explain(e);
      throw await this.unknown(t, `${why} ${MAYBE}`);
    }
    if (!(await this.store.calls.answered(call, t.attempt, answer))) {
      throw new AppError("unknown", `Someone tried this again in the meantime. ${MAYBE}`);
    }
    return this.save(t, answer, plan);
  }

  /**
   * A server can be paused for minutes, and by then someone may have settled this call or tried it
   * again. An answer that took long to arrive can be old news too, so then it is asked again.
   */
  private async mayStillSend({ id, attempt }: Try): Promise<void> {
    let asked: number;
    do {
      asked = Date.now();
      if (await this.store.calls.current(id, attempt)) continue;
      throw new AppError("conflict", "This took too long to start, so nothing was sent.");
    } while (Date.now() - asked > FRESH_MS);
  }

  private async save<T>(t: Try, answer: unknown, plan: Plan<T>): Promise<T> {
    let done: Done<T>;
    try {
      done = await plan.save(t.sent, answer, t.base);
    } catch (e) {
      if (!(e instanceof AppError)) console.error(`[unchained] call ${t.id} wasn't saved:`, e);
      const why = e instanceof AppError ? ` ${e.message}` : "";
      throw await this.unknown(t, `${NOT_SAVED}${why}`);
    }
    const { events, about } = succeeded(t.base, done);
    await this.end(t.base, "done", events, about);
    return done.result;
  }

  private failed = (base: Event, detail: string, only?: "unsent") =>
    this.end(base, "failed", [{ ...base, kind: "failed", detail }], { note: detail }, only);

  private end(
    base: Event,
    status: "done" | "failed",
    events: AuditEvent[],
    about: Parameters<Store["proposals"]["finish"]>[3],
    only?: "unsent",
  ): Promise<void> {
    return this.store.transaction(async (tx) => {
      if (base.proposal) await this.store.proposals.finish(tx, base.proposal, status, about);
      const settled = await this.store.calls.settle(tx, base.operation ?? "", only);
      if (only && !settled) throw new Late();
      await this.store.audit.append(tx, ...events);
    });
  }

  /** Saves that nobody knows how this ended, and returns the error that says so. */
  private async unknown({ id, attempt, base }: Omit<Try, "sent">, note: string) {
    await this.store
      .transaction(async (tx) => {
        const { proposal } = base;
        if (proposal) await this.store.proposals.finish(tx, proposal, "unknown", { note });
        if (!(await this.store.calls.giveUp(tx, id, attempt, note))) throw new Late();
        await this.store.audit.append(tx, { ...base, kind: "unknown", detail: note });
      })
      .catch(ignoreLate);
    return new AppError("unknown", note);
  }

  /** Ends a call with what a person found out. */
  async settle(h: Human, call: Call, done: boolean, reason: string): Promise<void> {
    const { id, resource, record, action, approval } = call;
    const event = { actor: auditActor(h), resource, record, action, reason };
    const base = baseOf(event, id, approval);
    const detail = `${h.name} checked: it was ${done ? "done" : "not done"}`;
    const entry: AuditEvent = { ...base, kind: done ? "succeeded" : "failed", detail };
    await begin(this.store, { actor: h, event: base, input: {} }, entry, async (tx) => {
      if (approval) {
        await this.store.proposals.finish(tx, approval.id, done ? "done" : "failed", {
          note: detail,
        });
      }
      if (!(await this.store.calls.settle(tx, id, "unknown"))) {
        throw new AppError("conflict", "This was already settled, or someone is trying it again.");
      }
    });
  }

  /** Gives calls an outcome whose server stopped halfway. */
  async tidy(): Promise<void> {
    for (const c of await this.store.calls.list({ lost: true })) {
      const { id, attempt, resource, record, action, reason, actor } = c;
      const base = baseOf({ actor, resource, record, action, reason }, id, c.approval);
      if (!c.sentAt) {
        await this.failed(base, "The server stopped before anything was sent.", "unsent").catch(
          ignoreLate,
        );
      } else await this.unknown({ id, attempt, base }, c.answered ? NOT_SAVED : `${LOST} ${MAYBE}`);
    }
  }
}

class NoAnswer extends ServiceError {}

/** Stops waiting when the time is up, also for code that doesn't look at the signal. */
async function within<T>(seconds: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    // First, so that what the code makes of the signal can't count as its answer.
    late.reject(new NoAnswer(`No answer within ${seconds} seconds.`));
    stop.abort();
  }, seconds * 1000);
  const work = (async () => fn(stop.signal))();
  work.catch(() => {});
  try {
    return await Promise.race([work, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

const explain = (e: unknown) =>
  e instanceof ServiceError ? e.message : "Something went wrong during the call.";

/**
 * Errors from a service's client often carry the request, with its key and personal data. So this
 * says what kind of error it was and where it came from, and leaves out its message.
 */
function logCarefully(id: string, e: unknown): void {
  const { name, code, status, stack } = (e ?? {}) as Record<string, unknown>;
  const kind = [name, code, status].filter(
    (v) => typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,60}$/.test(v)),
  );
  const where = typeof stack === "string" ? (stack.match(/^\s+at .*$/gm) ?? []).slice(0, 8) : [];
  console.error(
    [`[unchained] call ${id} failed: ${kind.join(" ") || "error"}`, ...where].join("\n"),
  );
}
