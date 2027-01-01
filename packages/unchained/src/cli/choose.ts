import type { TableInfo } from "../db/inspect.ts";
import { type Choice, pick } from "./prompt.ts";
import { type Candidate, candidates, findTable, tableName } from "./tables.ts";
import { dim, Problem, say, yellow } from "./terminal.ts";

export interface Wishes {
  /** Names typed by the person. Empty means: choose for me, or let me choose. */
  tables: string[];
  schema?: string | undefined;
  /** Nobody is there to answer questions. */
  quiet: boolean;
}

const rows = (t: TableInfo) =>
  t.estimatedRows ? `about ${t.estimatedRows.toLocaleString("en")} rows` : "";

const some = (names: string[], max = 8) =>
  names.slice(0, max).join(", ") + (names.length > max ? ` and ${names.length - max} more` : "");

/** Decides which tables the app gets. Explains what can't be used instead of skipping it quietly. */
export async function chooseTables(found: TableInfo[], wishes: Wishes): Promise<TableInfo[]> {
  const { schema } = wishes;
  const tables = schema ? found.filter((t) => t.schema === schema) : found;
  const schemas = [...new Set(found.map((t) => t.schema))];
  if (!tables.length) {
    throw schema && found.length
      ? new Problem(`There are no tables in the schema "${schema}".`, [
          `There are in: ${some(schemas)}`,
        ])
      : new Problem("There are no tables here that this database user can read.", [
          "Is it the right database? If it is, the user may need: GRANT SELECT ON ALL TABLES IN SCHEMA …",
        ]);
  }
  const all = candidates(tables);
  if (wishes.tables.length) {
    const named = [...new Set(wishes.tables.map((name) => one(all, name)))];
    for (const c of named) {
      if (c.note) say`${yellow("!")} ${c.name}: ${c.note}. Check what its file shows.`;
    }
    return named.map((c) => c.table);
  }

  const broken = all.filter((c) => c.problem);
  if (broken.length === all.length) {
    throw new Problem("None of these tables can be used yet.", broken.slice(0, 8).map(why));
  }
  if (schemas.length > 1 && !schema) {
    say`  ${dim(`Found tables in ${schemas.length} schemas: ${some(schemas)}. Use --schema to keep to one.`)}`;
  }
  const chosen = wishes.quiet
    ? all.filter((c) => c.selected)
    : await pick("Which tables?", all.map(toChoice)).then((on) => all.filter((_, i) => on[i]));
  if (!chosen.length) {
    throw new Problem("None of these tables is an obvious choice.", [
      `Name the ones you want: --tables ${tableName(tables[0] as TableInfo)}`,
    ]);
  }
  if (wishes.quiet) {
    for (const c of broken.slice(0, 5)) say`${yellow("!")} Skipped ${why(c)}`;
    if (broken.length > 5) say`${yellow("!")} Skipped ${broken.length - 5} more like these.`;
    const others = all.filter((c) => !c.selected && !c.problem).map((c) => c.name);
    if (others.length) say`  ${dim(`Not included: ${some(others)}. Use --tables to choose.`)}`;
  }
  return chosen.map((c) => c.table);
}

const why = (c: Candidate) => `${c.name}: ${c.problem}`;

const toChoice = (c: Candidate): Choice => ({
  label: c.name,
  note: c.problem ?? c.note ?? rows(c.table),
  on: c.selected,
  disabled: !!c.problem,
});

function one(all: Candidate[], name: string): Candidate {
  const [found, second] = findTable(all, name);
  if (!found) {
    const near = all.filter((c) => c.name.toLowerCase().includes(name.toLowerCase().slice(0, 4)));
    throw new Problem(`There is no table called ${name}.`, [
      ...(near.length ? [`Did you mean: ${some(near.map((c) => c.name))}`] : []),
    ]);
  }
  if (second) {
    throw new Problem(`More than one table is called ${name}.`, [
      `Say which: ${some([found, second].map((c) => `${c.table.schema}.${c.table.name}`))}`,
    ]);
  }
  if (found.problem) {
    throw new Problem(`${found.name} can't be used: ${found.problem}.`, [
      ...(/key/.test(found.problem)
        ? ["If another column is unique, write the file by hand and set primaryKey to it."]
        : []),
    ]);
  }
  return found;
}
