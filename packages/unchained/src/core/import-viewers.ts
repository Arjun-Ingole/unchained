import type { Row } from "../db/types.ts";
import type { Store } from "../store/index.ts";
import type { Proposal } from "../store/proposals.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { AppError } from "./errors.ts";
import type { ImportItem } from "./import-save.ts";
import { keyOf } from "./keys.ts";
import type { Rows } from "./rows.ts";
import { fixedValues, isWithin, judge, type Limit } from "./scope.ts";

/** What is kept with a file about its author: who they were then, and what their scope was. */
interface Author {
  who: Human;
  limits: { column: string; op: Limit["op"]; values: string[] }[][];
}
export const authorOf = (rows: Rows, h: Human, r: Resource): Author => ({
  who: { kind: "human", id: h.id, email: h.email, name: h.name, roles: h.roles },
  limits: rows
    .limits(h, r)
    .map((rule) => rule.map(({ column, op, values }) => ({ column: column.name, op, values }))),
});

/** The scope as it was. Null if it can't be told any more, such as after a column was renamed. */
function thenOf(r: Resource, { limits }: Author): Limit[][] | null {
  const rules = limits.map((rule) =>
    rule.flatMap(({ column, ...l }) => {
      const c = r.all.get(column);
      return c ? { ...l, column: c } : [];
    }),
  );
  return rules.every((rule, i) => rule.length === limits[i]?.length) ? rules : null;
}

/** Without what can move with time, such as "the last 30 days". */
const timeless = (limits: Limit[][]): Limit[][] =>
  limits.map((rule) =>
    rule.filter((l) => !(l.column.kind.startsWith("date") && /^[gl]te?$/.test(l.op))),
  );

/** Null if the file was altered or is gone. */
export async function readItems(store: Store, p: Proposal): Promise<ImportItem[] | null> {
  if (p.status !== "pending" && p.status !== "executing") return null;
  const text = p.input && (await store.imports.read(p.id));
  if (!text || store.imports.digestOf(text) !== p.input?.contents) return null;
  return JSON.parse(text) as ImportItem[];
}

/**
 * Whether someone may look into a file, which shows keys and values of everything in it. Each
 * record has to be one they can find now. What can't be found at all, because it is new or was
 * deleted, goes by what the requester could reach when they asked, not by what they can today.
 */
export async function seesAll(
  rows: Rows,
  store: Store,
  h: Human,
  r: Resource,
  p: Proposal,
): Promise<boolean> {
  // Both at the same moment, or a scope that moves with time would never be inside itself.
  const now = new Date();
  const own = rows.limits(h, r, now);
  // No conditions at all. Most approvers are like this, and need no look at the file.
  if (own.some((rule) => !rule.length)) return true;
  if (!own.length) return false;
  const author = p.input?.author as Author | undefined;
  const then = author && thenOf(r, author);
  // What moves with time is compared as it is now for both, and everything else as it was.
  const within =
    !!then &&
    isWithin(rows.limits(author.who, r, now), own) &&
    isWithin(timeless(then), timeless(own));
  const items = await readItems(store, p);
  // Without the file there is only its name to see.
  if (!items) return within || h.id === p.requester.id;
  const gone = await missing(rows, h, r, items);
  if (!gone) return false;
  const fixed = fixedValues(then ?? []);
  return items.every((x) =>
    x.record === null
      ? isInside(own, within, { ...fixed, ...x.input })
      : within || !gone.has(x.record),
  );
}

/** Inside for certain, or nothing against it and everything of the requester's would be. */
function isInside(own: Limit[][], within: boolean, values: Row): boolean {
  const verdict = judge(own, values);
  return verdict ?? within;
}

/** The records that don't exist any more. Null if one exists that this person can't find. */
async function missing(
  rows: Rows,
  h: Human,
  r: Resource,
  items: ImportItem[],
): Promise<Set<string> | null> {
  const ids = items.flatMap((x) => x.record ?? []);
  const { scope: _, ...everything } = r;
  const look = rows.guard(() =>
    r.conn.read(async (tx) => {
      const found = new Set((await rows.findMany(tx, h, r, ids)).map((row) => keyOf(r, row)));
      const hidden = ids.filter((id) => !found.has(id));
      const others = await rows.findMany(tx, h, everything, hidden);
      return others.length ? null : new Set(hidden);
    }),
  );
  return look.catch((e) => {
    // The key has other columns now, or another type, so nobody can say what the file is about.
    if (e instanceof AppError && e.code !== "unavailable") return null;
    throw e;
  });
}
