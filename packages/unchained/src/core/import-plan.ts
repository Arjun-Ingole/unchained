import type { Row } from "../db/types.ts";
import type { Access } from "./access.ts";
import { OUTSIDE } from "./changes.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import type { ImportFile, ImportRow } from "./import-file.ts";
import { findLinks, findMatches, GONE, type Match, markCopies } from "./import-match.ts";
import { type ImportRights, matching } from "./import-rules.ts";
import { fits, isHidden } from "./input.ts";
import { keyOf } from "./keys.ts";
import { holds } from "./lookup.ts";
import { MASK, type Rows } from "./rows.ts";
import type { Column } from "./schema.ts";
import { fixedValues } from "./scope.ts";
import { humanize } from "./words.ts";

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

/** Works out what each row means, without changing anything. */
export async function planImport(who: Importer, file: ImportFile): Promise<PlannedRow[]> {
  const { r } = who;
  const at = new Map(file.columns.map((name, i) => [name, i]));
  const cell = (x: ImportRow, name: string) => x.values[at.get(name) ?? -1] ?? null;
  const linked = await findLinks(who, file, cell);
  const matches = await findMatches(who, file, cell, linked);
  const keys = file.key ? matching(r, file.key) : [];

  const planned = file.rows.map((x, i): PlannedRow => {
    const problems: RowProblem[] = [];
    const say = (message: string, name?: string) => {
      // A link that wasn't found is also missing from the form. Once is enough.
      if (name && problems.some((p) => p.column === name)) return;
      problems.push({ row: x.row, ...(name ? { column: name } : {}), message });
    };
    const { key, column: by, label, problem, found } = matches[i] as Match;
    const before = found[0] ?? null;
    if (problem) say(problem, by);
    if (file.key && key === null && file.mode !== "create") say("Fill this in.", by);
    if (found.length > 1) say(`More than one record has this ${label}.`, by);
    if (before && file.mode === "create") say("A record with this value exists.", by);
    if (!before && key !== null && file.mode === "update") say(`${label}: ${GONE}`, by);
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
    const input = before ? changeOf(who, given, before, say, keys) : newRecord(who, given, say);
    if (problems.length) return { ...nothing, kind: "problem" };
    const same = before && !Object.keys(input).length;
    return { ...nothing, input, kind: before ? (same ? "same" : "update") : "create" };
  });
  markCopies(planned, matches, (row) => keyOf(r, row));
  return planned;
}

const column = (r: Resource, name: string) => r.all.get(name) as Column;

/** Values arrive as text. The form of an action takes real ones for these kinds. */
function typed(c: Column, text: string): unknown {
  if (c.kind === "boolean") return /^(true|false)$/.test(text) ? text === "true" : text;
  if (c.kind !== "json" && c.kind !== "list") return text;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

type Say = (message: string, column?: string) => void;

function parsed(rule: ImportRights["create"], input: Row, say: Say): Row {
  const result = rule?.input && fits(rule.input, input);
  if (result?.success) return result.data as Row;
  for (const issue of result?.error.issues ?? []) {
    say(issue.message, issue.path.length ? String(issue.path[0]) : undefined);
  }
  return {};
}

function newRecord({ rows, h, r, rights }: Importer, given: Map<string, string>, say: Say): Row {
  const fields = r.create?.fields ?? [];
  const scope = fixedValues(rows.limits(h, r));
  const input: Row = {};
  for (const [k, v] of Object.entries(scope)) {
    if (fields.includes(k)) input[k] = typed(column(r, k), String(v));
  }
  for (const [name, text] of given) {
    if (fields.includes(name)) input[name] = typed(column(r, name), text);
    else say("Can't be set on a new record.", name);
  }
  const values = parsed(rights.create, input, say);
  if (rows.outside(h, r, { ...scope, ...values })) say(OUTSIDE);
  return values;
}

function changeOf(
  { access, rows, h, r, rights }: Importer,
  given: Map<string, string>,
  before: Row,
  say: Say,
  keys: string[],
): Row {
  const input: Row = {};
  for (const [name, text] of given) {
    const c = column(r, name);
    if (keys.includes(name)) continue;
    const fixed = !rights.editable.includes(name);
    // Comparing would tell someone who may not see this value whether their guess is right.
    if (fixed && !access.canSee(h, r, c)) say("Can't be changed on an existing record.", name);
    else if (holds(c, before[name], text)) continue;
    else if (fixed) say("Can't be changed on an existing record.", name);
    else input[name] = typed(c, text);
  }
  if (!Object.keys(input).length) return {};
  if (r.allActions.edit?.available?.(before) === false) say("It can't be edited right now.");
  const values = parsed(rights.edit, input, say);
  if (rows.outside(h, r, { ...before, ...values })) say(OUTSIDE);
  return values;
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
