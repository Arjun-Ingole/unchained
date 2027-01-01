import { DatabaseError, type Problem, REFUSED } from "../errors.ts";

/**
 * Errors about the statement, the connection or the rights to use something, whose messages can't
 * hold a value. Others can: 'invalid input syntax for type integer: "…"'.
 */
const SAFE = /^(08|0A|25|28|3D|3F|40|42|53|55|57|58)/;

/** Of those, the ones that always have the same text: read-only, deadlocks and timeouts. */
const FIXED = /^(25006|40001|40P01|55P03|57014)$/;

/** Turns an error from a Postgres client into ours. Leaves anything else as it is. */
export function databaseError(e: unknown): unknown {
  if (e instanceof DatabaseError || !(e instanceof Error)) return e;
  const { code, errno } = e as { code?: unknown; errno?: unknown };
  const state = [errno, code].find((x) => typeof x === "string" && /^[0-9A-Z]{5}$/.test(x));
  if (typeof state !== "string") return e;
  // Set by what happens inside a function or trigger. That can raise any text with any code, and
  // can run a statement made from a value, which Postgres then quotes in its own words.
  const { where, routine } = e as { where?: unknown; routine?: unknown };
  const inside = !!where && !FIXED.test(state);
  const message =
    SAFE.test(state) && !inside && routine !== "exec_stmt_raise" ? e.message : REFUSED;
  return new DatabaseError(problemOf(state), state, message, e);
}

/** See "PostgreSQL Error Codes". The first two characters are the class. */
function problemOf(state: string): Problem {
  if (state === "55P03" || state === "57014") return "timeout";
  if (state.startsWith("22")) return "format";
  if (state.startsWith("23")) return "constraint";
  if (/^(08|40|53|55|57|58)/.test(state)) return "unavailable";
  return "other";
}
