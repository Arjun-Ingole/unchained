import { SQLiteError } from "bun:sqlite";
import { DatabaseError, type Problem, REFUSED } from "../errors.ts";
import { recognised } from "../wording.ts";

export const isBusy = (e: unknown) => e instanceof SQLiteError && [5, 6].includes(e.errno & 0xff);

/**
 * What SQLite says about a statement, as far as we repeat it. Functions use the same code for their
 * own errors, some of which quote a value: bad JSON path: '…'.
 */
const WORDING = [
  /^near "(.*)": syntax error$/,
  /^unrecognized token: "(.*)"$/,
  /^no such (?:column|table|function|index|view|savepoint|collation sequence): (.*)$/,
  /^ambiguous column name: (.*)$/,
  /^table (.*) has no column named (.*)$/,
  /^table (.*) has \d+ columns but \d+ values were supplied$/,
  /^table (.*) already exists$/,
  /^cannot (?:INSERT into|UPDATE) generated column "(.*)"$/,
  /^wrong number of arguments to function (.*)\(\)$/,
  /^misuse of (?:aggregate|aggregate function|window function):? (.*)$/,
  /^aggregate functions are not allowed in the GROUP BY clause$/,
  /^SELECTs to the left and right of [A-Z ]+ do not have the same number of result columns$/,
  /^(?:incomplete input|integer overflow|malformed JSON|row value misused)$/,
  /^cannot [A-Za-z ]+ (?:from )?within a transaction$/,
];

/** Turns an error from SQLite into ours. Leaves anything else as it is. */
export function databaseError(e: unknown, statement = ""): unknown {
  if (!(e instanceof SQLiteError)) return e;
  const code = e.code ?? `SQLITE_${e.errno}`;
  const message =
    code === "SQLITE_CONSTRAINT_TRIGGER"
      ? REFUSED
      : // Under any other code, SQLite names tables and columns but never a value.
        (e.errno & 0xff) === 1
        ? recognised(e.message, statement, WORDING)
        : e.message;
  return new DatabaseError(problemOf(e.errno, code), code, message, e);
}

function problemOf(errno: number, code: string): Problem {
  if (code === "SQLITE_CONSTRAINT_DATATYPE") return "format";
  switch (errno & 0xff) {
    case 5: // Busy
    case 6: // Locked
      return "timeout";
    case 18: // Too big
    case 20: // Mismatch
      return "format";
    case 19:
      return "constraint";
    case 7: // No memory
    case 10: // Disk error
    case 11: // Corrupt
    case 13: // Disk full
    case 14: // Can't open
      return "unavailable";
    default:
      return "other";
  }
}
