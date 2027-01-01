import { DatabaseError, type Problem, REFUSED } from "../errors.ts";
import { recognised } from "../wording.ts";

const FORMAT = [1264, 1265, 1267, 1292, 1366, 1367, 1406, 1411, 1416, 1525, 3140, 3141, 3988, 4078];
const CONSTRAINT = [1048, 1062, 1169, 1364, 1451, 1452, 1557, 1586, 1761, 1762, 3819, 4025];
/** Waited too long, was stopped, or gave way to another change that it blocked. */
const TIMEOUT = [1205, 1213, 1317, 1969, 3024, 3572];
const UNAVAILABLE = [1020, 1037, 1040, 1041, 1053, 1129, 1158, 1159, 1160, 1161, 1203, 1226, 1290];
/** What MySQL and MariaDB say about a statement or the rights to run it, as far as we repeat it. */
const WORDING: Record<number, RegExp> = {
  1044: /^Access denied for user '(.*)'@'(.*)' to database '(.*)'$/,
  1045: /^Access denied for user '(.*)'@'(.*)' \(using password: (?:YES|NO)\)$/,
  1046: /^No database selected$/,
  1049: /^Unknown database '(.*)'$/,
  1054: /^Unknown column '(.*)' in '(?:field list|where clause|order clause|group statement|on clause|having clause|[A-Z ]+)'$/,
  1064: /^You have an error in your SQL syntax; check the manual that corresponds to your (?:MySQL|MariaDB) server version for the right syntax to use near '(.*)' at line \d+$/,
  1142: /^[A-Z, ]+ command denied to user '(.*)'@'(.*)' for table (.*)$/,
  1143: /^[A-Z, ]+ command denied to user '(.*)'@'(.*)' for column '(.*)' in table '(.*)'$/,
  1146: /^Table '(.*)' doesn't exist$/,
  1227: /^Access denied; you need \(?at least one of\)? the [A-Z_, ]+ privilege\(s\) for this operation$/,
  1305: /^(?:FUNCTION|PROCEDURE|SAVEPOINT) (.*) does not exist$/,
  1370: /^(?:execute|alter routine) command denied to user '(.*)'@'(.*)' for routine '(.*)'$/,
  1665: /^Cannot execute statement: impossible to write to binary log since [A-Za-z_=, -]+\.?$/,
  1792: /^Cannot execute statement in a READ ONLY transaction\.?$/,
};

/**
 * Turns an error from Bun's MySQL client into ours. Leaves anything else as it is. Without a
 * statement it is about connecting, and then the server's own message can be trusted.
 */
export function databaseError(e: unknown, statement?: string): unknown {
  if (e instanceof DatabaseError || !(e instanceof Error)) return e;
  const { errno, sqlState, code } = e as { errno?: unknown; sqlState?: unknown; code?: unknown };
  if (typeof errno === "number" && typeof sqlState === "string") {
    // Messages such as "Duplicate entry 'x'" quote the value, which may be a sensitive one.
    const wording = WORDING[errno];
    const message = !wording
      ? REFUSED
      : statement === undefined
        ? e.message
        : recognised(e.message, statement, [wording]);
    return new DatabaseError(problemOf(errno, sqlState), `${errno} (${sqlState})`, message, e);
  }
  if (typeof code === "string" && /^ERR_MYSQL_.*(CONNECTION|TIMEOUT)/.test(code)) {
    return new DatabaseError("unavailable", code, e.message, e);
  }
  return e;
}

function problemOf(errno: number, state: string): Problem {
  if (TIMEOUT.includes(errno)) return "timeout";
  if (UNAVAILABLE.includes(errno) || state.startsWith("08")) return "unavailable";
  if (CONSTRAINT.includes(errno) || state.startsWith("23")) return "constraint";
  if (FORMAT.includes(errno) || state.startsWith("22")) return "format";
  return "other";
}
