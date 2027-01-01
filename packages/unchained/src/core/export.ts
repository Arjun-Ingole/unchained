import type { RecordView } from "./rows.ts";

export type ExportFormat = "csv" | "json";
export interface ExportFile {
  name: string;
  type: string;
  body: string;
  rows: number;
}

/** More than this is refused, never cut short without saying so. */
export const MAX_EXPORT = 10_000;

const NUMBER = /^-?\d+(\.\d+)?$/;
/** Spreadsheets run cells that start like this, also in their full-width forms. */
const FORMULA = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/;

function cell(value: unknown): string {
  if (value == null) return "";
  const raw = typeof value === "object" ? JSON.stringify(value) : String(value);
  // A leading apostrophe makes spreadsheets treat the cell as text.
  const text = FORMULA.test(raw) && !NUMBER.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const csvLine = (values: unknown[]) => `${values.map(cell).join(",")}\r\n`;

export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines = [columns, ...rows.map((row) => columns.map((c) => row[c]))];
  // The byte order mark makes Excel read the file as UTF-8.
  return `\uFEFF${lines.map(csvLine).join("")}`;
}

export function toFile(
  name: string,
  format: ExportFormat,
  columns: string[],
  records: Pick<RecordView, "values">[],
): ExportFile {
  const values = records.map((r) => r.values);
  const day = new Date().toISOString().slice(0, 10);
  return {
    name: `${name}-${day}.${format}`,
    type: format === "csv" ? "text/csv; charset=utf-8" : "application/json",
    body: format === "csv" ? toCsv(columns, values) : JSON.stringify(values, null, 2),
    rows: records.length,
  };
}
