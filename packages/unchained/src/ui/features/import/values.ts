import { optionLabel } from "../../lib/format.ts";
import type { Field } from "../../lib/types.ts";
import { fromLocal } from "../records/form.ts";

/** How a file writes numbers and dates. The same text means different things otherwise. */
export interface Formats {
  decimal: "." | ",";
  dates: "dmy" | "mdy";
}
export type Cell = { value: string | null; problem?: undefined } | { value: null; problem: string };
export type FieldType = Pick<Field, "type"> &
  Partial<Pick<Field, "options" | "optionLabels" | "numbers" | "format">>;

const problem = (text: string): Cell => ({ value: null, problem: text });
const quoted = (text: string) => `“${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`;

/** A cell as people meant it, without what spreadsheets do to text. */
function clean(raw: string): Cell {
  const text = raw.replaceAll("\u00a0", " ").trim();
  if (!text) return { value: null };
  // Our own exports put an apostrophe in front of text that a spreadsheet would run.
  if (/^'\s*[=+\-@＝＋－＠]/.test(text)) return { value: text.slice(1) };
  const kept = /^="(.*)"$/s.exec(text);
  if (kept) return { value: (kept[1] as string).replaceAll('""', '"') || null };
  if (text.startsWith("=")) {
    return problem(`${quoted(text)} is a formula. Paste it as a value in your spreadsheet.`);
  }
  if (/^#(REF!|N\/A|VALUE!|NAME\?|DIV\/0!|NUM!|NULL!)$/.test(text)) {
    return problem(`${text} is an error from your spreadsheet.`);
  }
  return { value: text };
}

/** The text of a cell as the server takes it, or what is wrong with it. */
export function convert(field: FieldType, raw: string, formats: Formats): Cell {
  const cell = clean(raw);
  const text = cell.value;
  if (text === null) return cell;
  switch (field.type) {
    case "number":
      if (typeof field.format === "object" && field.format.cents && !/^[+-]?\d+$/.test(text)) {
        return problem(`${quoted(text)} should be in the smallest unit, such as 1250 for 12.50.`);
      }
      return number(text, formats.decimal);
    case "boolean":
      if (/^(true|t|yes|y|1|x|✓)$/i.test(text)) return { value: "true" };
      if (/^(false|f|no|n|0)$/i.test(text)) return { value: "false" };
      return problem(`${quoted(text)} should be Yes or No.`);
    case "enum":
      return choice(field, text);
    case "list":
      return items(field, text, formats);
    case "date":
    case "datetime": {
      const moment = readMoment(text, formats.dates);
      if (!moment) return problem(`${quoted(text)} isn't a date we can read. Try 2027-01-31.`);
      if (field.type === "datetime") return { value: atTime(moment) };
      if (moment.time && !/^00:00(:00(\.0+)?)?$/.test(moment.time)) {
        return problem(`${quoted(text)} has a time of day, and this column only holds dates.`);
      }
      return { value: moment.date };
    }
    case "json":
      try {
        return { value: JSON.stringify(JSON.parse(text)) };
      } catch {
        return problem(`${quoted(text)} isn't valid JSON.`);
      }
    default:
      return { value: text };
  }
}

const simple = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, " ");

/** A choice by what is stored or what it is called, however it is written. */
function choice(field: FieldType, text: string): Cell {
  const options = field.options ?? [];
  const label = (o: string) => optionLabel(field, o);
  const found =
    options.find((o) => o === text) ??
    options.find((o) => label(o) === text) ??
    options.find((o) => [o, label(o)].map(simple).includes(simple(text)));
  if (found !== undefined) return { value: found };
  return problem(`${quoted(text)} isn't one of ${options.map(label).join(", ")}.`);
}

/** A list as our own exports write it, which is JSON, or as people do: a, b, c or a; b; c. */
function items(field: FieldType, text: string, formats: Formats): Cell {
  const exact = text.startsWith("[");
  const comma = !text.includes(";") && !(field.numbers && formats.decimal === ",");
  let found: string[];
  try {
    found = exact
      ? (JSON.parse(text) as unknown[]).map(String)
      : text
          .split(comma ? "," : ";")
          .map((x) => x.trim())
          .filter(Boolean);
  } catch {
    return problem(`${quoted(text)} isn't a list we can read. Try a, b, c.`);
  }
  const values: string[] = [];
  for (const item of found) {
    const cell = field.options
      ? choice(field, item)
      : field.numbers
        ? number(item, exact ? "." : formats.decimal)
        : { value: item };
    if (cell.value === null) return cell;
    values.push(cell.value);
  }
  return { value: JSON.stringify(values) };
}

const plainNumber = (text: string) => text.replace(/^([+-]?)[$€£¥₹]\s?|\s?[$€£¥₹]$/g, "$1");

function number(text: string, decimal: Formats["decimal"]): Cell {
  if (/^[+-]?\d+([.,]\d+)?e[+-]?\d+$/i.test(text)) {
    return problem(
      `${quoted(text)} was shortened by your spreadsheet. Show that column as plain numbers and save again.`,
    );
  }
  const group = decimal === "." ? "," : ".";
  const [whole = "", fraction, ...more] = plainNumber(text).split(decimal);
  const grouped = new RegExp(
    `^[+-]?\\d{1,3}([\\${group} '’\u202f]\\d{2,3})*[\\${group} '’\u202f]\\d{3}$`,
  );
  const good =
    !more.length &&
    (/^[+-]?\d+$/.test(whole) || grouped.test(whole) || (/^[+-]?$/.test(whole) && !!fraction)) &&
    (fraction === undefined || /^\d+$/.test(fraction));
  if (!good) return problem(`${quoted(text)} isn't a number.`);
  const digits = whole.replace(/[^\d-]/g, "");
  return { value: `${digits === "-" ? "-0" : digits || "0"}${fraction ? `.${fraction}` : ""}` };
}

interface Moment {
  date: string;
  time?: string | undefined;
  /** "Z" or "+02:00". Without one it is the time on this person's clock. */
  zone?: string | undefined;
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const TIME =
  /(?:[T ,]+(\d{1,2}):(\d\d)(?::(\d\d)(\.\d+)?)?\s*([ap]m)?\s*(Z|[+-]\d\d(?::?\d\d)?)?)?$/i;
const two = (n: number | string) => String(n).padStart(2, "0");

function readDay(text: string, order: Formats["dates"]): string | null {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (iso) return day(iso[1], iso[2], iso[3]);
  const parts = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d\d)$/.exec(text);
  if (parts) {
    const [, a, , b, year] = parts;
    return order === "dmy" ? day(year, b, a) : day(year, a, b);
  }
  const named =
    /^(\d{1,2})[ -]([a-z]{3,9})\.?[ ,-]+(\d{4}|\d\d)$/i.exec(text) ??
    /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4}|\d\d)$/i.exec(text);
  if (!named) return null;
  const [, a = "", b = "", year] = named;
  const [name, date] = /\d/.test(a) ? [b, a] : [a, b];
  const month = MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  return month ? day(year, month, date) : null;
}
function day(y: string | undefined, m: string | number = "", d: string | undefined = "") {
  const short = y?.length === 2;
  const year = short ? `${Number(y) < 70 ? 20 : 19}${y}` : y;
  const date = `${year}-${two(m)}-${two(d)}`;
  const at = new Date(`${date}T00:00:00Z`);
  // JavaScript reads February 31 as March 3.
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== date ? null : date;
}

function readMoment(text: string, order: Formats["dates"]): Moment | null {
  const found = TIME.exec(text);
  const date = readDay(text.slice(0, found?.index).trim(), order);
  if (!date) return null;
  const [, h, minutes, seconds = "00", fraction = "", half, zone] = found ?? [];
  if (h === undefined) return { date };
  let hour = Number(h);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (/p/i.test(half) ? 12 : 0);
  }
  if (hour > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null;
  const time = `${two(hour)}:${minutes}:${seconds}${fraction}`;
  if (!zone) return { date, time };
  const [, sign, zh, zm = "00"] = /^([+-])(\d\d):?(\d\d)?$/.exec(zone) ?? [];
  return { date, time, zone: sign ? `${sign}${zh}:${zm}` : "Z" };
}
const atTime = ({ date, time = "00:00:00", zone }: Moment) =>
  zone ? `${date}T${time}${zone}` : fromLocal(`${date}T${time}`);

export interface Guess<T> {
  value: T;
  /** False when every value could be read either way, so people should have a look. */
  sure: boolean;
}

/** Which of "1,234" and "1.234" is a little over one. */
export function guessDecimal(values: string[], separator: string): Guess<"." | ","> {
  let [point, comma, either] = [0, 0, 0];
  for (const raw of values) {
    const text = plainNumber(raw.trim());
    const marks = text.replace(/[^.,]/g, "");
    if (!marks) continue;
    const last = marks.at(-1);
    const mixed = marks.includes(".") && marks.includes(",");
    const threeAfter = /[.,]\d{3}$/.test(text) && !/^[+-]?0[.,]/.test(text);
    if (mixed || (marks.length === 1 && !threeAfter)) last === "." ? point++ : comma++;
    else if (marks.length > 1) last === "." ? comma++ : point++;
    else either++;
  }
  if (point !== comma) return { value: comma > point ? "," : ".", sure: true };
  // A comma can't both separate the cells and, without quotes, the decimals.
  return { value: separator === ";" ? "," : ".", sure: !either && !point };
}

/** Whether 03/04 is in April or in March. */
export function guessDates(values: string[], local = localOrder()): Guess<"dmy" | "mdy"> {
  let [dmy, mdy, either] = [0, 0, 0];
  for (const raw of values) {
    const found = /^(\d{1,2})([-/.])(\d{1,2})\2\d{2,4}\b/.exec(raw.trim());
    if (!found) continue;
    const [a, b] = [Number(found[1]), Number(found[3])];
    if (a > 12) dmy++;
    else if (b > 12) mdy++;
    else if (found[2] === ".") dmy += 0.5;
    else if (a !== b) either++;
  }
  if (dmy !== mdy) return { value: dmy > mdy ? "dmy" : "mdy", sure: true };
  return { value: local, sure: !either && !dmy };
}
function localOrder(): "dmy" | "mdy" {
  const parts = new Intl.DateTimeFormat().formatToParts(new Date(2027, 0, 31));
  const at = (type: string) => parts.findIndex((p) => p.type === type);
  return at("month") < at("day") && at("year") > at("day") ? "mdy" : "dmy";
}
