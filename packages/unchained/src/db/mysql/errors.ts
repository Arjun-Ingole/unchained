import { DatabaseError, type Problem } from "../errors.ts";

const FORMAT = [1264, 1265, 1267, 1292, 1366, 1367, 1406, 1411, 1416, 1525, 3140, 3141, 3988, 4078];
const CONSTRAINT = [1048, 1062, 1169, 1364, 1451, 1452, 1557, 1586, 1761, 1762, 3819, 4025];
/** Waited too long, was stopped, or gave way to another change that it blocked. */
const TIMEOUT = [1205, 1213, 1317, 1969, 3024, 3572];
const UNAVAILABLE = [1020, 1037, 1040, 1041, 1053, 1129, 1158, 1159, 1160, 1161, 1203, 1226, 1290];
/** Errors about the statement or the rights to run it, whose messages can't hold a value. */
const SAFE = [1044, 1045, 1046, 1049, 1054, 1064, 1142, 1143, 1146, 1227, 1305, 1370, 1665, 1792];

/** Turns an error from Bun's MySQL client into ours. Leaves anything else as it is. */
export function databaseError(e: unknown): unknown {
  if (e instanceof DatabaseError || !(e instanceof Error)) return e;
  const { errno, sqlState, code } = e as { errno?: unknown; sqlState?: unknown; code?: unknown };
  if (typeof errno === "number" && typeof sqlState === "string") {
    // Messages such as "Duplicate entry 'x'" quote the value, which may be a sensitive one.
    const message = SAFE.includes(errno) ? e.message : "The database refused this statement.";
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
