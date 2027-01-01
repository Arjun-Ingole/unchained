/* What a file is once the browser has read it. The UI shares this, so it must run there. */

/** More than this is refused before anything is read. All of them are saved together. */
export const MAX_IMPORT = 5_000;

export const MODES = ["create", "update", "both"] as const;
/** Only add records, only change existing ones, or whichever fits each row. */
export type ImportMode = (typeof MODES)[number];

/** Stands for all columns of a key that has several. A column's name can't be empty or start so. */
export const WHOLE_KEY = "$key";

/** Rows come as text, a list as JSON. An empty cell is null and means "nothing said about this". */
export interface ImportRow {
  /** The number people see in a spreadsheet. */
  row: number;
  values: (string | null)[];
  /** The version of the record this row was checked against, null if it was going to be new. */
  version?: string | null | undefined;
}
export interface ImportFile {
  mode: ImportMode;
  /** The column that says which record a row is about, or WHOLE_KEY. */
  key: string | null;
  columns: string[];
  rows: ImportRow[];
}
