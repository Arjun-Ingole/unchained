import type { Row } from "../db/types.ts";
import type { Change, Changed, Changes } from "./changes.ts";
import type { Resource } from "./compile.ts";
import { AppError } from "./errors.ts";
import type { RowProblem } from "./import-plan.ts";
import type { Rows } from "./rows.ts";
import type { Done } from "./run.ts";

/** One record of an import that was checked: everything needed to carry it out later. */
export interface ImportItem {
  row: number;
  /** Null for a new record. */
  record: string | null;
  version: string | null;
  input: Row;
}
/** Stops looking for more rows that the database refuses after this many, or this long. */
const MAX_REFUSED = 200;
const MAX_SEARCH_MS = 30_000;

/** A row stopped the import. Nothing was saved. */
class Refused extends Error {
  constructor(readonly problem: RowProblem) {
    super(problem.message);
  }
}
/** Undoes a transaction that was only a try. */
class Undo extends Error {}

const TAKEN =
  "The database refused this row. Often a value that has to be unique is already in use.";
export const CHANGED = "This record changed since the file was checked. Check the file again.";

/** Nothing was saved, because of these rows. */
export class RowsRefused extends AppError {
  constructor(readonly problems: RowProblem[]) {
    const [first] = problems;
    const more = problems.length - 1;
    super(
      "conflict",
      `Nothing was imported. Row ${first?.row}: ${first?.message}${more ? ` ${more} more rows have problems.` : ""}`,
    );
  }
}

/** Makes every change in one transaction. Throws RowsRefused, and saves nothing, if any fails. */
export async function saveAll(
  rows: Rows,
  by: Changes,
  r: Resource,
  items: ImportItem[],
  changes: Change[],
  operation: string,
) {
  const saved: Done<Changed>[] = [];
  try {
    await rows.guard(() =>
      r.conn.write(async (tx) => {
        for (const [i, c] of changes.entries()) {
          const done = rows.guard(() => by.apply(tx, c, operation));
          saved.push(await done.catch((e) => refuse(items[i] as ImportItem, e)));
        }
      }),
    );
    return saved;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    const at = items.findIndex((x) => x.row === e.problem.row);
    throw new RowsRefused([
      e.problem,
      ...(await more(rows, by, r, items.slice(at + 1), changes.slice(at + 1), operation)),
    ]);
  }
}

/**
 * Which of the other rows the database would refuse too, so that people can fix them at once.
 * Tries each in a transaction of its own that is always undone.
 */
async function more(
  rows: Rows,
  by: Changes,
  r: Resource,
  items: ImportItem[],
  changes: Change[],
  operation: string,
): Promise<RowProblem[]> {
  const problems: RowProblem[] = [];
  const until = performance.now() + MAX_SEARCH_MS;
  for (const [i, c] of changes.entries()) {
    if (problems.length >= MAX_REFUSED || performance.now() > until) break;
    const attempt = r.conn.write(async (tx) => {
      await rows.guard(() => by.apply(tx, c, operation));
      throw new Undo();
    });
    await attempt.catch((e) => {
      if (e instanceof Undo) return;
      const found = problemOf(items[i] as ImportItem, e);
      if (!found) throw e;
      problems.push(found);
    });
  }
  return problems;
}

/** Only what is wrong with the row itself. Trouble with the database is not a row's fault. */
function problemOf(x: ImportItem, e: unknown): RowProblem | null {
  if (!(e instanceof AppError) || e.code === "unavailable") return null;
  const gone = e.code === "not_found" ? "This record is gone, or you can't see it any more." : null;
  const stale = e.code === "conflict" && /changed since/.test(e.message) ? CHANGED : null;
  const taken = e.code === "conflict" && /constraint/.test(e.message) ? TAKEN : null;
  return { row: x.row, message: gone ?? stale ?? taken ?? e.message };
}
function refuse(x: ImportItem, e: unknown): never {
  const problem = problemOf(x, e);
  throw problem ? new Refused(problem) : e;
}
