import { csvLine } from "../../../core/export.ts";
import { type ImportFile, type ImportMode, WHOLE_KEY } from "../../../core/import-file.ts";
import type { RowProblem } from "../../../core/import-plan.ts";
import type { Importing } from "../../../core/imports.ts";
import type { CsvFile } from "./csv.ts";
import type { Target } from "./mapping.ts";
import { convert, type Formats } from "./values.ts";

type CheckedRow = Awaited<ReturnType<Importing["check"]>>["rows"][number];
/** A row of the file, what it will do, and everything that is wrong with it. */
export interface Reviewed extends CheckedRow {
  values: (string | null)[];
}
/** Where everything goes, and how the file is written. */
export interface Setup {
  mode: ImportMode;
  key: string | null;
  /** By column of the file: the field it fills in, or null to leave it out. */
  mapping: (string | null)[];
  formats: Formats;
}
interface ReadRow {
  row: number;
  values: (string | null)[];
  problems: RowProblem[];
}

const used = (mapping: Setup["mapping"]) =>
  mapping.flatMap((name, at) => (name === null ? [] : [{ name, at }]));
export const columnsOf = (mapping: Setup["mapping"]) => used(mapping).map((x) => x.name);

/** Turns the cells people want to import into values, noting those that can't be read. */
export function readRows(file: CsvFile, { mapping, formats }: Setup, targets: Target[]): ReadRow[] {
  const columns = used(mapping).map(({ name, at }) => {
    const field = targets.find((t) => t.name === name)?.field ?? { type: "text" as const };
    return { name, at, field };
  });
  return file.lines.map(({ row, cells }) => {
    const problems: RowProblem[] = [];
    const values = columns.map(({ name, at, field }) => {
      const raw = cells[at] ?? "";
      const cell = convert(field, raw, formats);
      if (!cell.problem) return cell.value;
      problems.push({ row, column: name, message: cell.problem });
      // Sent as it is, so the server doesn't take it for a cell that is empty.
      return raw.trim();
    });
    if (cells.slice(file.headers.length).some((c) => c.trim())) {
      problems.push({ row, message: "It has more cells than there are columns." });
    }
    return { row, values, problems };
  });
}

/** Requests can hold one megabyte. Most files reach the number of rows first. */
const PART_ROWS = 250;
const PART_SIZE = 400_000;

export function partsOf(rows: ReadRow[]): ReadRow[][] {
  const parts: ReadRow[][] = [];
  let size = PART_SIZE;
  for (const row of rows) {
    const own = JSON.stringify(row.values).length;
    const part = parts.at(-1);
    if (!part || part.length >= PART_ROWS || size + own > PART_SIZE) {
      parts.push([row]);
      size = own;
    } else {
      part.push(row);
      size += own;
    }
  }
  return parts;
}

/** Puts what we noticed ourselves together with what the server answered. */
export function merge(read: ReadRow[], checked: CheckedRow[]): Reviewed[] {
  return read.map((x, i) => {
    const answer = checked[i] as CheckedRow;
    const own = new Set(x.problems.map((p) => p.column));
    const problems = [
      ...x.problems,
      ...answer.problems.filter((p) => !p.column || !own.has(p.column)),
    ];
    return {
      ...answer,
      values: x.values,
      problems,
      kind: problems.length ? "problem" : answer.kind,
    };
  });
}

/** The server sees one part at a time, so copies in different parts are found here. */
export function markCopies(rows: Reviewed[], setup: Setup, wholeKey: string[] = []): Reviewed[] {
  const names = setup.key === WHOLE_KEY ? wholeKey : setup.key === null ? [] : [setup.key];
  const at = names.map((name) => columnsOf(setup.mapping).indexOf(name));
  const [column] = names;
  if (!column || at.includes(-1)) return rows;
  const keyOf = (x: Reviewed) => {
    if (x.record !== null) return `id ${x.record}`;
    const parts = at.map((i) => x.values[i]);
    return parts.every((p) => p) ? JSON.stringify(parts) : null;
  };
  const groups = Map.groupBy(rows, keyOf);
  return rows.map((x) => {
    const key = keyOf(x);
    const other = (groups.get(key) ?? []).find((o) => o !== x);
    if (!key || !other || x.problems.some((p) => p.column === column)) return x;
    const message = `The same as in row ${other.row}.`;
    const problems = [...x.problems, { row: x.row, column, message }];
    return { ...x, problems, kind: "problem" };
  });
}

/** Adds what the server refused when it was about to save. */
export const withProblems = (rows: Reviewed[], found: RowProblem[]): Reviewed[] => {
  const byRow = Map.groupBy(found, (p) => p.row);
  return rows.map((x) => {
    const more = byRow.get(x.row);
    return more ? { ...x, kind: "problem", problems: [...x.problems, ...more] } : x;
  });
};

export const isReady = (x: Reviewed) => x.kind === "create" || x.kind === "update";

export const toFile = (setup: Setup, rows: Pick<Reviewed, "row" | "values">[]): ImportFile => ({
  ...{ mode: setup.mode, key: setup.key, columns: columnsOf(setup.mapping) },
  rows: rows.map(({ row, values, ...x }) => ({
    ...{ row, values },
    ...("version" in x ? { version: x.version as string | null } : {}),
  })),
});

/** The rows that were left out, as they were in the file, with what is wrong in a last column. */
export function problemFile(file: CsvFile, rows: Reviewed[], labels: Map<string, string>): string {
  const bad = new Map(rows.filter((x) => x.problems.length).map((x) => [x.row, x.problems]));
  const say = (p: RowProblem) =>
    p.column ? `${labels.get(p.column) ?? p.column}: ${p.message}` : p.message;
  const lines = file.lines
    .filter((x) => bad.has(x.row))
    .map(({ row, cells }) => [
      ...file.headers.map((_, i) => cells[i] ?? ""),
      (bad.get(row) ?? []).map(say).join(" "),
    ]);
  // The byte order mark makes Excel read the file as UTF-8.
  return `\uFEFF${[[...file.headers, "Problem"], ...lines].map(csvLine).join("")}`;
}
