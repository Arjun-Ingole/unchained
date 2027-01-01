import type { Row } from "../db/types.ts";
import type { Resource } from "./compile.ts";
import { type ImportFile, type ImportRow, WHOLE_KEY } from "./import-file.ts";
import type { Importer, PlannedRow } from "./import-plan.ts";
import { matching } from "./import-rules.ts";
import { joinKey, keyOf } from "./keys.ts";
import { lookup, lookupKeys, spelling } from "./lookup.ts";
import type { Column } from "./schema.ts";
import { plainTitle } from "./titles.ts";

export const GONE = "Not found, or you don't have access to it.";

/** What the texts in the link columns stand for, by column and then by text. */
type Answer = { id: string } | { problem: string };
export type FoundLinks = Map<string, Map<string, Answer>>;
export type Cells = (x: ImportRow, name: string) => string | null;

/** A file can name a linked record by its key or, more likely, by its title. */
export async function findLinks(
  { access, rows, h, r }: Importer,
  file: ImportFile,
  cell: Cells,
): Promise<FoundLinks> {
  const one = async (name: string, target: Resource): Promise<Map<string, Answer>> => {
    const texts = file.rows.flatMap((x) => cell(x, name) ?? []);
    if (!access.canRead(h, target)) {
      return new Map(texts.map((t) => [t, { problem: GONE }]));
    }
    const byKey = await lookup(rows, h, target, target.keys[0], texts);
    const rest = texts.filter((t) => !byKey.get(t)?.length);
    const title = target.cols.find((c) => c.name === plainTitle(target));
    const byTitle = rest.length && title ? await lookup(rows, h, target, title, rest) : new Map();
    const answers = texts.map((t): [string, Answer] => {
      const found: Row[] = byKey.get(t)?.length ? (byKey.get(t) ?? []) : (byTitle.get(t) ?? []);
      const [first] = found;
      if (!first) return [t, { problem: GONE }];
      if (found.length === 1) return [t, { id: keyOf(target, first) }];
      const problem = `More than one of ${target.label} is called this. Use its key instead.`;
      return [t, { problem }];
    });
    return new Map(answers);
  };
  const columns = [...r.linked].filter(([name]) => file.columns.includes(name));
  const found = await Promise.all(columns.map(([name, target]) => one(name, target)));
  return new Map(columns.map(([name], i) => [name, found[i] as Map<string, Answer>]));
}

/** Which record a row is about, as far as it says. */
export interface Match {
  /** One text for what it says, null if that isn't complete. */
  key: string | null;
  /** The column to name when something is wrong with it. */
  column: string | undefined;
  /** What to call it. */
  label: string;
  /** A link in the key that wasn't found. */
  problem: string | null;
  /** The records that fit, two if it isn't clear which one is meant. */
  found: Row[];
}

export async function findMatches(
  who: Importer,
  file: ImportFile,
  cell: Cells,
  links: FoundLinks,
): Promise<Match[]> {
  const { rows, h, r } = who;
  const names = file.key ? matching(r, file.key) : [];
  const columns = names.map((name) => r.all.get(name) as Column);
  const label = columns.map((c) => c.label).join(" and ");
  type Read = { column: string | undefined; problem: string | null; parts?: string[] };
  const read = file.rows.map((x): Read => {
    const parts: string[] = [];
    for (const name of names) {
      const text = cell(x, name);
      const link = text === null ? undefined : links.get(name)?.get(text);
      if (link && "problem" in link) return { column: name, problem: link.problem };
      if (text === null) return { column: name, problem: null };
      parts.push(link ? link.id : text);
    }
    return { column: names[0], problem: null, ...(parts.length ? { parts } : {}) };
  });
  const keys = read.flatMap((x) => (x.parts ? [x.parts] : []));
  const find = await (async () => {
    const [column] = columns;
    if (!column) return () => [];
    if (file.key !== WHOLE_KEY) {
      const found = await lookup(rows, h, r, column, keys.flat());
      return ([text = ""]: string[]) => found.get(text) ?? [];
    }
    const found = await lookupKeys(rows, h, r, keys);
    const byKey = new Map(keys.map((parts, i) => [parts, found[i]]));
    return (parts: string[]) => [byKey.get(parts) ?? []].flat();
  })();
  return read.map(({ column, problem, parts }) => ({
    ...{ column, problem, label },
    key: parts ? joinKey(parts.map((p, i) => spelling(columns[i] as Column, p))) : null,
    found: parts ? find(parts) : [],
  }));
}

/** Two rows about one record: nobody can know which was meant, so neither is used. */
export function markCopies(planned: PlannedRow[], matches: Match[], idOf: (row: Row) => string) {
  const groups = Map.groupBy(planned.keys(), (i) => {
    const before = planned[i]?.before;
    return before ? `id ${idOf(before)}` : (matches[i]?.key ?? null);
  });
  for (const [key, group] of groups) {
    if (key === null || group.length < 2) continue;
    for (const i of group) {
      const p = planned[i] as PlannedRow;
      const column = matches[i]?.column;
      const others = group.filter((x) => x !== i).map((x) => planned[x]?.row);
      const shown = others.slice(0, 3).join(", ");
      const which = `${others.length > 1 ? "rows" : "row"} ${shown}${others.length > 3 ? "…" : ""}`;
      const message = `The same as in ${which}.`;
      p.problems.push({ row: p.row, ...(column ? { column } : {}), message });
      p.kind = "problem";
    }
  }
}
