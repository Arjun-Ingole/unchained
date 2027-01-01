import type { z } from "zod";
import type { Row } from "../db/types.ts";
import type { Resource, Rule } from "./compile.ts";
import type { AnyAction } from "./define.ts";
import { AppError } from "./errors.ts";
import { MASK } from "./rows.ts";

export const MIN_REASON = 8;

/** Checks a reason given by a person or agent and returns it trimmed. */
export function parseReason(raw: unknown): string {
  const reason = typeof raw === "string" ? raw.trim().slice(0, 2000) : "";
  if (reason.length < MIN_REASON) {
    throw new AppError("invalid", `Give a reason of at least ${MIN_REASON} characters.`);
  }
  return reason;
}

export function needsPeer(a: Rule, record: Row, input: Row, preview = false): boolean {
  if (!a.approval) return false;
  if (!a.approval.when) return true;
  // Before there is input, a condition can't be judged. Don't promise either way.
  if (preview) return false;
  return a.approval.when({ record, input });
}

/** Whether an input field holds something that must not be logged or shown. */
export const isHidden = (r: Resource, a: Pick<Rule, "masked">, name: string): boolean =>
  !!r.all.get(name)?.sensitive || !!a.masked?.includes(name);

export function maskInput(r: Resource, a: Pick<Rule, "masked">, input: Row): Row {
  return Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k, isHidden(r, a, k) ? MASK : v]),
  );
}

/**
 * Checks input against a form. What every object has, such as "constructor", isn't a value someone
 * gave, but would look like one to the form if a column has that name.
 */
export const fits = (form: z.ZodType, raw: unknown) =>
  form.safeParse(
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? Object.assign(Object.create(null), raw)
      : raw,
  );

export function parseInput(a: Pick<Rule, "input">, raw: unknown): Row {
  if (!a.input) return {};
  const parsed = fits(a.input, raw ?? {});
  if (parsed.success) return parsed.data as Row;
  const issue = parsed.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  throw new AppError("invalid", `${where}${issue?.message ?? "Invalid input"}`);
}

/** Said once for each action, not each time a record is opened. */
const failed = new WeakSet<object>();

/** What an action's form starts with. `open` holds what everyone may see of the record. */
export function startOf(r: Resource, a: AnyAction, open: Row): Row {
  let given: Row = {};
  try {
    given = a.start?.(open) ?? {};
  } catch (e) {
    // The form still works when it starts empty.
    if (!failed.has(a)) console.error(`[unchained] start of "${a.label}" failed on a record:`, e);
    failed.add(a);
  }
  const shape = a.input?.shape ?? {};
  return Object.fromEntries(
    Object.entries(given).filter(
      ([k, v]) => v != null && Object.hasOwn(shape, k) && !isHidden(r, a, k),
    ),
  );
}
