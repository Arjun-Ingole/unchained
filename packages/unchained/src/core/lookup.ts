import { Params } from "../db/dialect.ts";
import type { Row } from "../db/types.ts";
import { decimal, moment } from "../db/values.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { AppError } from "./errors.ts";
import { joinKey } from "./keys.ts";
import { at, building, type Rows } from "./rows.ts";
import type { Column } from "./schema.ts";

/** How many values one query looks for. */
const CHUNK = 500;
/** One is enough to know a record, and two to know that a value is not unique. */
const EACH = 2;

const quietly = <T>(fn: () => T): T | null => {
  try {
    return fn();
  } catch {
    return null;
  }
};

/** One spelling per value, so that "01" and "1" are the same number. */
export function spelling(c: Column, text: string): string {
  if (c.kind === "number") return quietly(() => decimal(text).text) ?? text;
  // These have one value that can be written with either. All other text is as it is written.
  if (/^(uuid|bytea|inet|cidr|macaddr|(var)?binary|(tiny|medium|long)?blob)/i.test(c.type)) {
    return text.toLowerCase();
  }
  // Fills up with spaces, which don't count.
  return c.type === "bpchar" ? text.replace(/ +$/, "") : text;
}

/** Whether a record already holds the value that a file has as text. */
export function holds(c: Column, current: unknown, text: string): boolean {
  if (current == null) return false;
  if (c.kind === "list") {
    const items = (v: unknown) => JSON.stringify([v].flat().map(String));
    return quietly(() => items(JSON.parse(text))) === items(current);
  }
  if (c.kind === "json") {
    return quietly(() => JSON.stringify(JSON.parse(text))) === JSON.stringify(current);
  }
  const now = current instanceof Date ? current.toISOString() : String(current);
  if (c.kind === "number") return spelling(c, now) === spelling(c, text);
  if (c.kind === "datetime") {
    const [a, b] = [quietly(() => moment(now)), quietly(() => moment(text))];
    return !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
  }
  return now === text;
}

/**
 * Finds records by the values of one column, as far as this person may see them. By value: none,
 * one, or two if more than one record has it.
 */
export async function lookup(
  rows: Rows,
  h: Human,
  r: Resource,
  c: Column,
  values: string[],
  from: "conn" | "reader" = "conn",
): Promise<Map<string, Row[]>> {
  const found = new Map<string, Row[]>();
  const select = async (texts: string[], limit: number) => {
    const params = new Params(r.dialect);
    const scope = rows.scope(h, r, params);
    if (scope === null) return [];
    const match = building(() => r.dialect.among(at(r, c.name), c, texts, params));
    const tail = `${scope} AND ${match} LIMIT ${limit}`;
    return rows.guard(() => r[from].read((tx) => rows.select(tx, r, tail, params)));
  };
  /** Null if the answer can't be told apart by value. */
  const together = async (texts: string[]): Promise<boolean> => {
    const limit = texts.length * EACH;
    const all = await select(texts, limit + 1).catch(refusedValue);
    if (!all || all.length > limit) return false;
    const bySpelling = Map.groupBy(all, (row) => spelling(c, String(row[c.name])));
    const wanted = new Set(texts.map((t) => spelling(c, t)));
    if ([...bySpelling.keys()].some((k) => !wanted.has(k))) return false;
    for (const t of texts) found.set(t, (bySpelling.get(spelling(c, t)) ?? []).slice(0, EACH));
    return true;
  };
  const unique = [...new Set(values)];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    if (await together(chunk)) continue;
    // One value of the wrong kind spoils the whole query, so find out about each on its own.
    for (const t of chunk) found.set(t, (await select([t], EACH).catch(refusedValue)) ?? []);
  }
  return found;
}

/**
 * Finds records by all columns of their key, as far as this person may see them. Each key is a
 * list of texts, and the answer has the same order.
 */
export async function lookupKeys(
  rows: Rows,
  h: Human,
  r: Resource,
  keys: string[][],
): Promise<(Row | null)[]> {
  const spelled = (parts: string[]) =>
    joinKey(r.keys.map((k, i) => spelling(k, parts[i] as string)));
  const found = new Map<string, Row>();
  const look = async (some: string[][]) => {
    const all = await rows.guard(() =>
      r.conn.read((tx) => rows.findMany(tx, h, r, some.map(joinKey))),
    );
    for (const row of all) found.set(spelled(r.keys.map((k) => String(row[k.name]))), row);
    return true;
  };
  for (let i = 0; i < keys.length; i += CHUNK) {
    const chunk = keys.slice(i, i + CHUNK);
    if (await look(chunk).catch(refusedValue)) continue;
    for (const key of chunk) await look([key]).catch(refusedValue);
  }
  return keys.map((key) => found.get(spelled(key)) ?? null);
}

/** No record can have a value that doesn't fit the column. */
function refusedValue(e: unknown): null {
  if (e instanceof AppError && e.code === "invalid") return null;
  throw e;
}
