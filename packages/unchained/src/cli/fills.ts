import type { ColumnInfo, TableInfo } from "../db/inspect.ts";
import { words } from "./names.ts";
import { Code, type Value } from "./print.ts";

/*
 * ORMs such as Prisma, Drizzle and Django fill in keys and times in the app, so the database has no
 * default for them. These guesses write down what such an app does, for a person to check.
 */

/** What the generated file takes from the framework to fill columns. */
export type Helper = "cuid" | "now" | "ulid" | "uuid";

const named = (c: ColumnInfo) => words(c.name).join(" ");
const CREATED =
  /^(date )?(created|inserted|added|creation)( (at|on|date|time|datetime|timestamp))?$/;
const UPDATED =
  /^(date )?(last )?(updated|modified|changed)( (at|on|date|time|datetime|timestamp))?$/;
const isTime = (c: ColumnInfo) => c.kind === "datetime" || c.kind === "date";

/** How the app probably makes this key, going by its type and length. Null if a person types it. */
function keyFill(c: ColumnInfo): { uses: Helper; code: string } | null {
  if (!/(^| )(id|uuid|guid|ulid|cuid)$/.test(named(c))) return null;
  if (c.type === "uuid" || c.length === 36) return { uses: "uuid", code: "uuid" };
  if (c.length === 32 || (/binary/.test(c.type) && c.length === 16)) {
    return { uses: "uuid", code: '() => uuid().replaceAll("-", "")' };
  }
  if (c.kind !== "text" || /binary|blob|bytea/.test(c.type)) return null;
  if (c.length === 26 || /ulid$/.test(named(c))) return { uses: "ulid", code: "ulid" };
  return c.length === undefined || c.length >= 25 ? { uses: "cuid", code: "cuid" } : null;
}

export interface Fills {
  defaults: Record<string, Value>;
  touch: Record<string, Value>;
  uses: Helper[];
  /** A key that is made, which may not be how the app makes it. */
  guessedKey: boolean;
}

/** What to fill in when records are added or changed, because the database doesn't. */
export function findFills(t: TableInfo): Fills {
  const found: Fills = { defaults: {}, touch: {}, uses: [], guessedKey: false };
  const writable = t.columns.filter((c) => !c.generated);
  const [key, ...more] = writable.filter((c) => t.primaryKey.includes(c.name));
  const made = key && !more.length && !key.hasDefault ? keyFill(key) : null;
  if (key && made) {
    found.defaults[key.name] = new Code(made.code);
    found.uses.push(made.uses);
    found.guessedKey = true;
  }
  for (const c of writable) {
    if (!isTime(c) || t.primaryKey.includes(c.name)) continue;
    if (UPDATED.test(named(c))) found.touch[c.name] = new Code("now");
    else if (CREATED.test(named(c)) && !c.hasDefault) found.defaults[c.name] = new Code("now");
    else continue;
    if (!found.uses.includes("now")) found.uses.push("now");
  }
  return found;
}
