import type { Row } from "../db/types.ts";
import type { Access } from "./access.ts";
import { OUTSIDE } from "./changes.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import type { ImportFile, ImportRow } from "./import-file.ts";
import type { ImportRights } from "./import-rules.ts";
import { isHidden } from "./input.ts";
import { keyOf } from "./keys.ts";
import { holds, lookup, spelling } from "./lookup.ts";
import { MASK, type Rows } from "./rows.ts";
import { type Column, humanize } from "./schema.ts";

/** What stops a row, and where. Without a column it is about the whole row. */
export interface RowProblem {
  row: number;
  column?: string;
  message: string;
}
/** What a row will do. Values are as the database will get them. */
export interface PlannedRow {
  row: number;
  /** "same": the record already has all of these values. */
  kind: "create" | "update" | "same" | "problem";
  input: Row;
  /** The record it changes, null for a new one. */
  before: Row | null;
  problems: RowProblem[];
}
type Changes = Record<string, { from: unknown; to: unknown }>;

/** Who imports into what. */
export interface Importer {
  access: Access;
  rows: Rows;
  h: Human;
  r: Resource;
  rights: ImportRights;
}

const GONE = "Not found, or you don't have access to it.";

/** Works out what each row means, without changing anything. */
export async function planImport(who: Importer, file: ImportFile): Promise<PlannedRow[]> {
  const { rows, h, r } = who;
  const at = new Map(file.columns.map((name, i) => [name, i]));
  const cell = (x: ImportRow, name: string) => x.values[at.get(name) ?? -1] ?? null;
  const links = await Promise.all(
    file.columns.flatMap(async (name) => {
      const target = r.linked.get(name);
      if (!target) return [];
      const texts = file.rows.flatMap((x) => cell(x, name) ?? []);
      return [[name, await findLinks(who, target, texts)] as const];
    }),
  );
  const linked = new Map(links.flat());
  const keyed = file.key ? column(r, file.key) : null;
  const keys = keyed ? file.rows.flatMap((x) => cell(x, keyed.name) ?? []) : [];
  const existing = keyed ? await lookup(rows, h, r, keyed, keys) : new Map<string, Row[]>();

  const planned = file.rows.map((x): PlannedRow => {
    const problems: RowProblem[] = [];
    const say = (message: string, name?: string) => {
      // A link that wasn't found is also missing from the form. Once is enough.
      if (name && problems.some((p) => p.column === name)) return;
      problems.push({ row: x.row, ...(name ? { column: name } : {}), message });
    };
    const key = keyed ? cell(x, keyed.name) : null;
    const label = keyed?.label ?? "";
    const matches = key === null ? [] : (existing.get(key) ?? []);
    const before = matches[0] ?? null;
    if (keyed && key === null && file.mode !== "create") say("Fill this in.", keyed.name);
    if (matches.length > 1) say(`More than one record has this ${label}.`, keyed?.name);
    if (before && file.mode === "create") say("A record with this value exists.", keyed?.name);
    if (!before && key !== null && file.mode === "update") say(`${label}: ${GONE}`, keyed?.name);
    const nothing = { row: x.row, before, input: {}, problems };
    // Without knowing which record it is about, nothing else can be judged.
    if (problems.length) return { ...nothing, kind: "problem" };
    const given = new Map<string, string>();
    for (const name of file.columns) {
      const text = cell(x, name);
      const link = text === null ? undefined : linked.get(name)?.get(text);
      if (link && "problem" in link) say(link.problem, name);
      else if (text !== null) given.set(name, link ? link.id : text);
    }
    const input = before
      ? changeOf(who, given, before, say, keyed?.name)
      : newRecord(who, given, say);
    if (problems.length) return { ...nothing, kind: "problem" };
    const same = before && !Object.keys(input).length;
    return { ...nothing, input, kind: before ? (same ? "same" : "update") : "create" };
  });
  if (keyed) markCopies(r, keyed, file, planned, (x) => cell(x, keyed.name));
  return planned;
}

const column = (r: Resource, name: string) => r.all.get(name) as Column;

/** Values arrive as text. The form of an action takes real ones for these two kinds. */
function typed(c: Column, text: string): unknown {
  if (c.kind === "boolean") return /^(true|false)$/.test(text) ? text === "true" : text;
  if (c.kind !== "json") return text;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

type Say = (message: string, column?: string) => void;

function parsed(rule: ImportRights["create"], input: Row, say: Say): Row {
  const result = rule?.input?.safeParse(input);
  if (result?.success) return result.data as Row;
  for (const issue of result?.error.issues ?? []) {
    say(issue.message, issue.path.length ? String(issue.path[0]) : undefined);
  }
  return {};
}

function newRecord({ rows, h, r, rights }: Importer, given: Map<string, string>, say: Say): Row {
  const fields = r.create?.fields ?? [];
  const scope = rows.scopeValues(h, r);
  const input: Row = {};
  for (const [k, v] of Object.entries(scope ?? {})) {
    if (fields.includes(k)) input[k] = typed(column(r, k), String(v));
  }
  for (const [name, text] of given) {
    if (fields.includes(name)) input[name] = typed(column(r, name), text);
    else say("Can't be set on a new record.", name);
  }
  const values = parsed(rights.create, input, say);
  if (rows.outside(h, r, values)) say(OUTSIDE);
  return values;
}

function changeOf(
  { access, rows, h, r, rights }: Importer,
  given: Map<string, string>,
  before: Row,
  say: Say,
  key: string | undefined,
): Row {
  const input: Row = {};
  for (const [name, text] of given) {
    const c = column(r, name);
    if (name === key) continue;
    const fixed = !r.edit?.fields.includes(name);
    // Comparing would tell someone who may not see this value whether their guess is right.
    if (fixed && !access.canSee(h, r, c)) say("Can't be changed on an existing record.", name);
    else if (holds(c, before[name], text)) continue;
    else if (fixed) say("Can't be changed on an existing record.", name);
    else input[name] = typed(c, text);
  }
  if (!Object.keys(input).length) return {};
  const values = parsed(rights.edit, input, say);
  if (rows.outside(h, r, values)) say(OUTSIDE);
  return values;
}

/** Two rows about one record: nobody can know which was meant, so neither is used. */
function markCopies(
  r: Resource,
  c: Column,
  file: ImportFile,
  planned: PlannedRow[],
  cellOf: (x: ImportRow) => string | null,
) {
  const groups = Map.groupBy(planned.keys(), (i) => {
    const key = cellOf(file.rows[i] as ImportRow);
    const before = planned[i]?.before;
    return key === null ? null : before ? `id ${keyOf(r, before)}` : spelling(c, key);
  });
  for (const [key, group] of groups) {
    if (key === null || group.length < 2) continue;
    for (const i of group) {
      const p = planned[i] as PlannedRow;
      const others = group.filter((x) => x !== i).map((x) => planned[x]?.row);
      const shown = others.slice(0, 3).join(", ");
      const which = `${others.length > 1 ? "rows" : "row"} ${shown}${others.length > 3 ? "…" : ""}`;
      p.problems.push({ row: p.row, column: c.name, message: `The same as in ${which}.` });
      p.kind = "problem";
    }
  }
}

/** A file can name a linked record by its key or, more likely, by its title. */
async function findLinks({ access, rows, h }: Importer, target: Resource, texts: string[]) {
  const answers = new Map<string, { id: string } | { problem: string }>();
  if (!access.canRead(h, target)) {
    return new Map(texts.map((t) => [t, { problem: GONE }]));
  }
  const byKey = await lookup(rows, h, target, target.keys[0], texts);
  const rest = texts.filter((t) => !byKey.get(t)?.length);
  const title = column(target, target.title);
  const byTitle = rest.length ? await lookup(rows, h, target, title, rest) : new Map();
  for (const t of texts) {
    const found: Row[] = byKey.get(t)?.length ? (byKey.get(t) ?? []) : (byTitle.get(t) ?? []);
    const [first] = found;
    answers.set(
      t,
      !first
        ? { problem: GONE }
        : found.length > 1
          ? { problem: `More than one of ${target.label} is called this. Use its key instead.` }
          : { id: keyOf(target, first) },
    );
  }
  return answers;
}

/** What a row does to each column, with everything sensitive masked. */
export function changesOf(r: Resource, before: Row | null, input: Row): Changes {
  return Object.fromEntries(
    Object.entries(input).map(([name, to]) => {
      if (isHidden(r, {}, name)) return [name, { from: before ? MASK : null, to: MASK }];
      return [name, { from: before?.[name] ?? null, to }];
    }),
  );
}

export const labelOf = (r: Resource, name: string) => r.all.get(name)?.label ?? humanize(name);
