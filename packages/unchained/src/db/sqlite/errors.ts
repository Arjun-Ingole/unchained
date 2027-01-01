import { SQLiteError } from "bun:sqlite";
import { DatabaseError, type Problem, REFUSED } from "../errors.ts";

export const isBusy = (e: unknown) => e instanceof SQLiteError && [5, 6].includes(e.errno & 0xff);

/** Turns an error from SQLite into ours. Leaves anything else as it is. */
export function databaseError(e: unknown): unknown {
  if (!(e instanceof SQLiteError)) return e;
  const code = e.code ?? `SQLITE_${e.errno}`;
  // SQLite names tables and columns, never values. Only triggers and text search repeat those.
  const quotes = code === "SQLITE_CONSTRAINT_TRIGGER" || e.message.startsWith("fts5:");
  return new DatabaseError(problemOf(e.errno, code), code, quotes ? REFUSED : e.message, e);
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
