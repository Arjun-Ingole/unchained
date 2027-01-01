import type { ResourceDef } from "./define.ts";
import type { Column } from "./schema.ts";
import { type Statuses, tonesOf } from "./status.ts";

/**
 * How a column looks:
 * - currency: a code such as "EUR", or the column that holds it. Set `cents` if the column counts
 *   in the smallest unit, so 1250 is 12.50.
 * - percent: 12.5 is 12.5%. fraction: 0.125 is 12.5%.
 * - url and email: links. image: a small picture if its address is on one of the app's
 *   `imageHosts`, and a link otherwise.
 * - multiline: keeps line breaks, and is edited in a larger box.
 */
export type Format =
  | "percent"
  | "fraction"
  | "url"
  | "email"
  | "image"
  | "multiline"
  | { currency: string; cents?: boolean };

export interface Display {
  /** Instead of a name made from the column's own. */
  label?: string;
  /** What someone needs to know to fill it in or read it. Shown with the column and its field. */
  help?: string;
  format?: Format;
  /**
   * For choices: which are good, bad, done or waiting, where the guess from their names is wrong.
   * False if they aren't a status.
   */
  status?: false | Statuses;
}

/** A list of choices, or what to call each stored value, e.g. { 0: "Open", 1: "Closed" }. */
export type Choices = string[] | Record<string, string>;

type Def = Partial<Pick<ResourceDef, "sensitive" | "choices" | "display">>;
type Shown = Pick<Column, "label" | "help" | "format" | "options" | "optionLabels" | "kind">;

/** What the definition adds to a column. */
export function describeColumn(c: Column, def: Def): Column {
  const shown: Partial<Shown> = {};
  const display = Object.hasOwn(def.display ?? {}, c.name) ? def.display?.[c.name] : undefined;
  if (display?.label) shown.label = display.label;
  if (display?.help) shown.help = display.help;
  if (display?.format) shown.format = display.format;
  const choices = Object.hasOwn(def.choices ?? {}, c.name) ? def.choices?.[c.name] : undefined;
  if (choices) {
    shown.options = Array.isArray(choices) ? choices : Object.keys(choices);
    if (!Array.isArray(choices)) shown.optionLabels = choices;
    if (c.kind !== "list") shown.kind = "enum";
  }
  const made = { ...c, ...shown };
  const tones = made.kind === "enum" ? tonesOf(made, display?.status) : null;
  return tones ? { ...made, tones } : made;
}

const CURRENCY = /^[A-Z]{3}$/;

/** Checks `choices` and `display` when the app starts. */
export function checkDisplay(
  r: ResourceDef,
  need: (col: string) => Column,
  fail: (message: string) => never,
): void {
  for (const col of Object.keys(r.choices ?? {})) {
    const c = need(col);
    if (!c.options?.length) fail(`choices of "${col}" is empty`);
    if (!["enum", "list"].includes(c.kind) || c.generated) fail(`"${col}" can't have choices`);
  }
  for (const [col, { format, status }] of Object.entries(r.display ?? {})) {
    const c = need(col);
    if (status !== undefined) checkStatus(c, status || {}, fail);
    if (!format) continue;
    const numeric = typeof format === "object" || format === "percent" || format === "fraction";
    if (c.kind !== (numeric ? "number" : "text")) {
      fail(`"${col}" is ${c.type}, so it can't be shown as ${JSON.stringify(format)}`);
    }
    if (typeof format !== "object" || CURRENCY.test(format.currency)) continue;
    // Shown next to the amount, so it must be something everyone may see.
    const { currency } = format;
    if (need(currency).sensitive || !r.columns.includes(currency)) {
      fail(`the currency of "${col}" is in "${currency}", so list that in columns`);
    }
  }
}

function checkStatus(c: Column, status: Statuses, fail: (message: string) => never): void {
  if (c.kind !== "enum") fail(`"${c.name}" has no choices, so it can't be a status`);
  const values = Object.values(status).flat();
  const unknown = values.find((v) => !c.options?.includes(v));
  if (unknown !== undefined) fail(`"${unknown}" isn't one of the choices of "${c.name}"`);
  if (new Set(values).size < values.length) fail(`a choice of "${c.name}" has two statuses`);
}

/**
 * These end up in the content security policy. A wildcard such as *.example.com would let in
 * whatever anyone can put on a shared server, so each host is named in full.
 */
export function checkImageHosts(hosts: string[] = []): void {
  for (const host of hosts) {
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/.test(host)) continue;
    throw new Error(
      `imageHosts: "${host}" must be the full name of one server, such as images.example.com`,
    );
  }
}
