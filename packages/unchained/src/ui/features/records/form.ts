import { ApiError } from "../../lib/api.ts";
import type { Column, Field } from "../../lib/types.ts";

/** What people typed, always as text. An empty text means no value. */
export type Values = Record<string, string>;
export type Problems = Record<string, string>;
/**
 * "edit" sends what changed. "create" and "run" send what was filled in. "bulk" is an edit of
 * many records, where an empty field means "leave it as it is".
 */
export type Mode = "create" | "edit" | "run" | "bulk";

export const MIN_REASON = 8;

const two = (n: number) => String(n).padStart(2, "0");
/** A moment as a date and time field takes it: local time, without a zone. */
export function toLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const date = `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const seconds = d.getSeconds() ? `:${two(d.getSeconds())}` : "";
  return `${date}T${two(d.getHours())}:${two(d.getMinutes())}${seconds}`;
}
export const fromLocal = (local: string) => new Date(local).toISOString();

/** A list in a form is kept as JSON, so its items can hold anything. */
export const itemsOf = (value: string): string[] => (value ? JSON.parse(value) : []);

const textOf = (f: Field, v: unknown): string => {
  if (v == null) return "";
  if (f.type === "list") return JSON.stringify([v].flat().map(String));
  if (f.type === "datetime") return toLocal(String(v));
  return typeof v === "object" || f.type === "json" ? JSON.stringify(v, null, 2) : String(v);
};

/** What the form starts with. A masked value is never filled in as if it were the real one. */
export const startValues = (
  fields: Field[],
  values: Record<string, unknown> = {},
  columns: Column[] = [],
): Values =>
  Object.fromEntries(
    fields.map((f) => {
      const masked = columns.find((c) => c.name === f.name)?.sensitive;
      return [f.name, f.preset ?? (masked ? "" : textOf(f, values[f.name]))];
    }),
  );

export const edited = (values: Values, start: Values) =>
  Object.keys(values).filter((k) => values[k] !== start[k]);

function inputValue(f: Field, v: string): unknown {
  if (v === "" && f.nullable) return null;
  if (f.type === "list") return f.numeric ? itemsOf(v).map(Number) : itemsOf(v);
  if (f.type === "boolean") return v === "true";
  if (f.type === "datetime") return fromLocal(v);
  if (f.type === "json") return JSON.parse(v);
  return f.numeric ? Number(v) : v;
}

/** What to send. Fields that were left alone are left out. */
export function toInput(fields: Field[], values: Values, start: Values, mode: Mode) {
  const send = fields.filter((f) => {
    const v = values[f.name] ?? "";
    return mode === "edit" ? v !== start[f.name] : v !== "" || (mode !== "bulk" && f.required);
  });
  return Object.fromEntries(send.map((f) => [f.name, inputValue(f, values[f.name] ?? "")]));
}

const NUMBER = /^-?\d+(\.\d+)?$/;

function problemOf(f: Field, v: string, start: string, mode: Mode): string | null {
  if (f.type === "list") {
    const wrong = f.numbers ? itemsOf(v).find((x) => !NUMBER.test(x)) : undefined;
    return wrong === undefined ? null : `“${wrong}” isn't a number.`;
  }
  if (v === "") {
    if (mode === "bulk") return null;
    if (mode !== "edit") return f.required && !f.nullable ? "Fill this in." : null;
    const mustHave = !f.nullable && f.type !== "text" && f.type !== "longtext";
    return v !== start && mustHave ? "This can't be empty." : null;
  }
  if (f.type === "number" && !NUMBER.test(v)) return "Enter a number.";
  if (f.type === "json") {
    try {
      JSON.parse(v);
    } catch {
      return "This isn't valid JSON.";
    }
  }
  return null;
}

export function problemsIn(fields: Field[], values: Values, start: Values, mode: Mode): Problems {
  return Object.fromEntries(
    fields.flatMap((f) => {
      const problem = problemOf(f, values[f.name] ?? "", start[f.name] ?? "", mode);
      return problem ? [[f.name, problem]] : [];
    }),
  );
}

export const reasonProblem = (reason: string) =>
  reason.trim().length < MIN_REASON
    ? `Say why, in at least ${MIN_REASON} characters. It is kept in the audit log.`
    : null;

/** The validator's wording is for programmers. These are the cases people run into. */
export function plain(message: string): string {
  const short = /^Too small: expected string to have >=(\d+) char/.exec(message);
  if (short) return short[1] === "1" ? "Fill this in." : `Use at least ${short[1]} characters.`;
  const long = /^Too big: expected string to have <=(\d+) char/.exec(message);
  if (long) return `Use at most ${long[1]} characters.`;
  const least = /^Too small: expected \w+ to be (>=?)(\S+)/.exec(message);
  if (least) return `Must be ${least[1] === ">" ? "more than" : "at least"} ${least[2]}.`;
  const most = /^Too big: expected \w+ to be (<=?)(\S+)/.exec(message);
  if (most) return `Must be ${most[1] === "<" ? "less than" : "at most"} ${most[2]}.`;
  if (message.startsWith("Invalid input: expected")) return "Fill this in.";
  return message;
}

/** Finds the field a refusal is about, from "note: Too small…" or "Vendor: not found…". */
export function fieldProblem(fields: Field[], error: unknown): Problems | null {
  if (!(error instanceof ApiError) || error.code !== "invalid") return null;
  const [, where, message] = /^([^:]+): (.+)$/s.exec(error.message) ?? [];
  const f = fields.find(
    (x) => x.name === where?.split(".")[0] || x.label === where || `${x.label} ID` === where,
  );
  if (!f || !message) return null;
  const text = plain(message);
  return { [f.name]: text.charAt(0).toUpperCase() + text.slice(1) };
}

type Changes = Record<string, { from: unknown; to: unknown }>;
/** What changed between two reads of a record, in the columns people can see. */
export const changesBetween = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Changes =>
  Object.fromEntries(
    Object.keys(after)
      .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
      .map((k) => [k, { from: before[k], to: after[k] }]),
  );

/** Puts someone's edits on top of a newer version: their own changes win, the rest is updated. */
export const rebase = (values: Values, start: Values, latest: Values): Values =>
  Object.fromEntries(
    Object.keys(values).map((k) => [k, (values[k] === start[k] ? latest[k] : values[k]) as string]),
  );
