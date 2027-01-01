import { DatabaseError } from "./errors.ts";

/*
 * Checks for values that arrive as text, for databases that would otherwise accept a wrong one:
 * reading "abc" as 0, cutting off digits, or moving a number that is too large to the nearest one
 * that fits. Postgres refuses all of these itself.
 */

export const wrongFormat = () =>
  new DatabaseError("format", "value", "A value doesn't fit its column.");

/** A whole number between two limits, in its shortest form. */
export function integer(text: string, min: bigint, max: bigint): string {
  const t = text.trim();
  if (!/^[+-]?\d{1,100}$/.test(t)) throw wrongFormat();
  const n = BigInt(t.replace("+", ""));
  if (n < min || n > max) throw wrongFormat();
  return String(n);
}

export interface Decimal {
  text: string;
  /** Digits before the decimal point, without zeros in front. */
  whole: number;
  /** Digits after it, without zeros at the end. */
  scale: number;
}
export function decimal(text: string): Decimal {
  const [, sign, int = "", fraction = ""] =
    /^([+-]?)(\d{1,400})(?:\.(\d{0,400}))?$/.exec(text.trim()) ?? [];
  if (!int) throw wrongFormat();
  const whole = int.replace(/^0+/, "");
  const part = fraction.replace(/0+$/, "");
  const number = `${whole || "0"}${part ? `.${part}` : ""}`;
  const negative = sign === "-" && /[1-9]/.test(number);
  return { text: negative ? `-${number}` : number, whole: whole.length, scale: part.length };
}

export function float(text: string): number {
  const t = text.trim();
  const n = Number(t);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) || !Number.isFinite(n)) throw wrongFormat();
  return n;
}

export function boolean(text: string): boolean {
  if (/^(true|t|1)$/i.test(text)) return true;
  if (/^(false|f|0)$/i.test(text)) return false;
  throw wrongFormat();
}

/** Bytes written as hexadecimal digits. */
export function hex(text: string): string {
  if (!/^([0-9a-f]{2})*$/i.test(text)) throw wrongFormat();
  return text.toLowerCase();
}

const MOMENT =
  /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d\d):?(\d\d)?)?)?$/i;

/** A moment in UTC, with its fraction of a second apart. Without a zone it already is in UTC. */
export function moment(text: string): { date: string; time: string; fraction: string } {
  const m = MOMENT.exec(text.trim());
  if (!m) throw wrongFormat();
  const [, y, mo, d, h = "00", mi = "00", s = "00", fraction = "", sign, oh = "00", om = "00"] = m;
  const local = `${y}-${mo}-${d}T${h}:${mi}:${s}.000Z`;
  const at = Date.parse(local);
  // Date.parse() turns February 31 into March 3, which is not what was asked for.
  if (Number.isNaN(at) || new Date(at).toISOString() !== local) throw wrongFormat();
  const offset = (Number(oh) * 60 + Number(om)) * (sign === "-" ? -60_000 : 60_000);
  if (Number(oh) > 15 || Number(om) > 59) throw wrongFormat();
  const utc = new Date(at - offset).toISOString();
  if (!/^\d{4}-/.test(utc)) throw wrongFormat();
  return { date: utc.slice(0, 10), time: utc.slice(11, 19), fraction: fraction.replace(/0+$/, "") };
}

export function date(text: string): string {
  const found = moment(text);
  if (!/^\d{4}-\d\d-\d\d$/.test(text.trim())) throw wrongFormat();
  return found.date;
}

/**
 * A floating point number as people write it: 15 digits, which is what such a number can hold
 * reliably, and no exponent.
 */
export function approximate(text: string): string {
  const [mantissa = "0", exponent = "0"] = Number(Number(text).toPrecision(15))
    .toExponential()
    .split("e");
  const digits = mantissa.replace(/[-.]/g, "");
  const point = Number(exponent) + 1;
  const number =
    point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? digits.padEnd(point, "0")
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return mantissa.startsWith("-") ? `-${number}` : number;
}
