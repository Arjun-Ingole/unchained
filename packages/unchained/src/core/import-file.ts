/* What a file is once the browser has read it. The UI shares this, so it must run there. */

/** More than this is refused before anything is read. All of them are saved together. */
export const MAX_IMPORT = 5_000;

export const MODES = ["create", "update", "both"] as const;
/** Only add records, only change existing ones, or whichever fits each row. */
export type ImportMode = (typeof MODES)[number];

/** Rows come as text. An empty cell is null and means "nothing said about this". */
export interface ImportRow {
  /** The number people see in a spreadsheet. */
  row: number;
  values: (string | null)[];
  /** The version of the record this row was checked against, null if it was going to be new. */
  version?: string | null | undefined;
}
export interface ImportFile {
  mode: ImportMode;
  /** The column that says which record a row is about. */
  key: string | null;
  columns: string[];
  rows: ImportRow[];
}
