import type { ImportMode } from "../../../core/import-file.ts";
import type { Column, Field, Resource } from "../../lib/types.ts";
import type { CsvFile } from "./csv.ts";
import { type Formats, type Guess, guessDates, guessDecimal } from "./values.ts";

export type ImportInfo = NonNullable<Resource["import"]>;

/** A place a column of the file can go: a field, or only the key that records are matched by. */
export interface Target {
  name: string;
  label: string;
  field: Pick<Field, "type" | "options">;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const joined = (s: string) => plain(s).replaceAll(" ", "");

const asField = (c: Column): Target["field"] => ({ type: c.kind === "number" ? "number" : "text" });

/** Where columns can go. Keys come last if records are only found by them, never changed. */
export function targetsOf(r: Resource, info: ImportInfo, mode: ImportMode): Target[] {
  const fields = info.fields.filter(
    (f) => (f.creates && mode !== "update") || (f.changes && mode !== "create"),
  );
  const keys = r.columns.filter(
    (c) => info.keys.includes(c.name) && !fields.some((f) => f.name === c.name),
  );
  return [
    ...fields.map((f) => ({
      name: f.name,
      label: f.label,
      // Linked records are found by key or title, so what it is called is text.
      field: f.link ? { type: "text" as const } : f,
    })),
    ...(mode === "create"
      ? []
      : keys.map((c) => ({ name: c.name, label: c.label, field: asField(c) }))),
  ];
}

/** Guesses which field each column is meant for. Each field is used once. */
export function guessMapping(headers: string[], targets: Target[]): (string | null)[] {
  const left = new Set(targets);
  const found: (string | null)[] = headers.map(() => null);
  const pass = (fits: (header: string, t: Target) => boolean) => {
    for (const [i, h] of headers.entries()) {
      if (found[i] !== null) continue;
      const fitting = [...left].filter((t) => fits(h, t));
      const [only] = fitting;
      if (!only || fitting.length > 1) continue;
      found[i] = only.name;
      left.delete(only);
    }
  };
  const names = (t: Target) => [t.name, t.label, t.name.replace(/_id$/, "")].map(joined);
  pass((h, t) => joined(h) === joined(t.name) || joined(h) === joined(t.label));
  pass((h, t) => names(t).includes(joined(h)));
  // "Customer email" for "Email", and "Due" for "Due date", but never "ID" for "Paid".
  pass((h, t) => {
    const [a, b] = [plain(h).split(" "), plain(t.label).split(" ")];
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return short.every((w) => w.length > 2 && long.includes(w));
  });
  return found;
}

const TELLING = /^(e_?mail|number|code|sku|slug|reference|ref|handle|username|order_number)$/;

/** The column that most likely tells records apart. */
export function guessKey(r: Resource, info: ImportInfo, used: string[]): string | null {
  const keys = info.keys.filter((k) => used.includes(k));
  const primary = r.columns.find((c) => c.primary)?.name;
  return (
    keys.find((k) => k === primary) ??
    keys.find((k) => TELLING.test(k)) ??
    keys.find((k) => k === r.title) ??
    null
  );
}

/** What the columns that hold numbers and dates look like. Null where there are none. */
export function guessFormats(file: CsvFile, mapping: (string | null)[], targets: Target[]) {
  const valuesOf = (...types: Field["type"][]) => {
    const columns = mapping.flatMap((name, i) => {
      const type = targets.find((t) => t.name === name)?.field.type;
      return type && types.includes(type) ? [i] : [];
    });
    return columns.length
      ? file.lines.flatMap((x) => columns.map((i) => x.cells[i] ?? "")).filter(Boolean)
      : null;
  };
  const numbers = valuesOf("number");
  const dates = valuesOf("date", "datetime");
  const decimal: Guess<Formats["decimal"]> | null =
    numbers && guessDecimal(numbers, file.separator);
  const order: Guess<Formats["dates"]> | null = dates && guessDates(dates);
  return { decimal, dates: order };
}
