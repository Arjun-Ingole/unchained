/**
 * What went wrong, in terms that mean the same for every database:
 * - format: a value doesn't fit its column
 * - constraint: a unique, foreign key, check or required value rule refused the change
 * - timeout: it took too long, or waited too long for someone else
 * - unavailable: the database itself has a problem, so trying again may help
 * - other: the statement was refused for another reason
 */
export type Problem = "format" | "constraint" | "timeout" | "unavailable" | "other";

/** Instead of the database's own message, when that could quote a value. */
export const REFUSED = "The database refused this statement.";

/** Where an error happened, without its message, which the stack repeats. */
function frames(e: Error): string {
  const stack = e.stack ?? "";
  const at = stack.indexOf(e.message);
  // A message can have lines of its own that look like part of the stack.
  const after = at < 0 ? "" : stack.slice(at + e.message.length);
  return after
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
}

/**
 * An error from a database. It never holds the statement's values, because errors end up in logs.
 * Drivers attach them, so the original error is left behind on purpose.
 */
export class DatabaseError extends Error {
  constructor(
    readonly problem: Problem,
    /** The database's own code for the error. */
    readonly code: string,
    message: string,
    from?: unknown,
  ) {
    super(message);
    const where = from instanceof Error && frames(from);
    if (where) this.stack = `${this.name}: ${message}\n${where}`;
  }
}
