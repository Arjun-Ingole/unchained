import { MAX_IMPORT } from "../../../core/import-file.ts";

/** Something is wrong with the file as a whole. The message says what to do. */
export class FileProblem extends Error {}

export interface Line {
  /** The number a spreadsheet shows, where the names of the columns are row 1. */
  row: number;
  cells: string[];
}
export interface CsvFile {
  headers: string[];
  lines: Line[];
  separator: string;
}

export const MAX_FILE = 20 * 1024 * 1024;
const SEPARATORS = [",", ";", "\t", "|"];
/** How many lines decide which separator a file uses. */
const SAMPLE = 30;

const starts = (bytes: Uint8Array, ...with_: number[]) => with_.every((b, i) => bytes[i] === b);

/** Reads text in whatever encoding a spreadsheet saved it in. */
export function decode(bytes: Uint8Array): string {
  if (starts(bytes, 0x50, 0x4b, 3, 4) || starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    throw new FileProblem(
      "This is a spreadsheet, not a CSV file. Open it, choose Save as or Download, and pick CSV.",
    );
  }
  if (starts(bytes, 0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  // Plain text has no zero bytes, but every second byte of most UTF-16 is one.
  if (starts(bytes, 0xff, 0xfe) || (bytes[1] === 0 && bytes[3] === 0)) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes.subarray(0, 4096).includes(0)) {
    throw new FileProblem("This isn't a text file. Save your spreadsheet as CSV and try again.");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // What Excel uses on Windows unless told otherwise.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Splits text into cells. Cells in quotes may hold separators, quotes and new lines. */
function split(text: string, separator: string, max = Number.POSITIVE_INFINITY): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];
  let at = 0;
  const end = () => {
    lines.push(line);
    line = [];
  };
  while (at < text.length && lines.length < max) {
    let cell = "";
    if (text[at] === '"') {
      const opened = at++;
      for (;;) {
        const quote = text.indexOf('"', at);
        if (quote < 0) {
          const row = text.slice(0, opened).split(/\r\n|\r|\n/).length;
          throw new FileProblem(`A quotation mark opened on line ${row} is never closed.`);
        }
        cell += text.slice(at, quote);
        at = quote + 1;
        if (text[at] !== '"') break;
        cell += '"';
        at++;
      }
    }
    const from = at;
    while (at < text.length && text[at] !== separator && text[at] !== "\n" && text[at] !== "\r") {
      at++;
    }
    line.push(cell + text.slice(from, at));
    if (text[at] === separator) {
      at++;
      // A separator at the very end still starts one more cell.
      if (at === text.length) line.push("");
      continue;
    }
    end();
    at += text[at] === "\r" && text[at + 1] === "\n" ? 2 : 1;
  }
  if (line.length) end();
  return lines;
}

const isBlank = (cells: string[]) => cells.every((c) => !c.trim());

/** The one that cuts most lines into the same number of cells, and into more than one. */
function findSeparator(text: string): string {
  const scores = SEPARATORS.map((separator) => {
    const lines = sample(text, separator).filter((x) => !isBlank(x));
    const width = lines[0]?.length ?? 1;
    const even = lines.filter((x) => x.length === width).length / (lines.length || 1);
    return { separator, score: width > 1 ? even * 100 + Math.min(width, 50) : 0 };
  });
  const best = scores.reduce((a, b) => (b.score > a.score ? b : a));
  return best.separator;
}
/** A separator that isn't the right one can leave quotes open. That only rules it out. */
function sample(text: string, separator: string): string[][] {
  try {
    return split(text, separator, SAMPLE);
  } catch {
    return [];
  }
}

export function parseCsv(given: string): CsvFile {
  let text = given.replace(/^\uFEFF/, "");
  const named = /^"?sep=(.)"?(\r\n|\r|\n)/i.exec(text);
  if (named) text = text.slice(named[0].length);
  const separator = named?.[1] ?? findSeparator(text);
  const [first = [], ...rest] = split(text, separator);
  const lines = rest.map((cells, i) => ({ row: i + 2, cells })).filter((x) => !isBlank(x.cells));
  if (isBlank(first)) {
    throw new FileProblem(
      lines.length
        ? "The first row is empty. It should hold the names of the columns."
        : "This file is empty.",
    );
  }
  if (!lines.length) throw new FileProblem("This file has column names, but no rows under them.");
  if (lines.length > MAX_IMPORT) {
    const [has, max] = [lines.length, MAX_IMPORT].map((n) => n.toLocaleString());
    throw new FileProblem(`This file has ${has} rows. Split it into files of ${max} at most.`);
  }
  // Spreadsheets often save empty columns after the last real one.
  let width = first.length;
  while (!first[width - 1]?.trim() && !lines.some((x) => x.cells[width - 1]?.trim())) width--;
  return { headers: unique(first.slice(0, width)), lines, separator };
}

/** Every column needs a name of its own to be told apart on screen. */
function unique(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((h, i) => {
    const name = h.trim() || `Column ${i + 1}`;
    const times = (seen.get(name) ?? 0) + 1;
    seen.set(name, times);
    return times > 1 ? `${name} (${times})` : name;
  });
}
