import { DatabaseError, type Problem } from "../errors.ts";

/** Turns an error from a Postgres client into ours. Leaves anything else as it is. */
export function databaseError(e: unknown): unknown {
  if (e instanceof DatabaseError || !(e instanceof Error)) return e;
  const { code, errno } = e as { code?: unknown; errno?: unknown };
  const state = [errno, code].find((x) => typeof x === "string" && /^[0-9A-Z]{5}$/.test(x));
  if (typeof state !== "string") return e;
  return new DatabaseError(problemOf(state), state, e.message, e);
}

/** See "PostgreSQL Error Codes". The first two characters are the class. */
function problemOf(state: string): Problem {
  if (state === "55P03" || state === "57014") return "timeout";
  if (state.startsWith("22")) return "format";
  if (state.startsWith("23")) return "constraint";
  if (/^(08|40|53|55|57|58)/.test(state)) return "unavailable";
  return "other";
}
