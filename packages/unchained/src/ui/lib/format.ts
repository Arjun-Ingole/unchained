/** "on_hold" becomes "On hold". */
export const words = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export const day = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const dayThisYear = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

export const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const shown = (date: Date, format: Intl.DateTimeFormat, otherwise: string) =>
  Number.isNaN(date.getTime()) ? otherwise : format.format(date);
/** A moment in local time, or the text itself when it isn't one, such as "infinity". */
export const moment = (text: string, format = time) => shown(new Date(text), format, text);
/** A date without a time, which is the same day everywhere. */
export const calendarDay = (text: string) => shown(new Date(`${text}T00:00:00`), day, text);

/** "just now", "5m ago", "3h ago", then a date, with the year only when it isn't this one. */
export function relative(at: string | Date, now = Date.now()): string {
  const date = new Date(at);
  const minutes = (now - date.getTime()) / 60_000;
  if (minutes >= 0 && minutes < 1) return "just now";
  if (minutes >= 1 && minutes < 60) return `${Math.floor(minutes)}m ago`;
  if (minutes >= 60 && minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  const thisYear = date.getFullYear() === new Date(now).getFullYear();
  return (thisYear ? dayThisYear : day).format(date);
}

/** Groups digits as text, because turning a large value into a number could round it. */
export function digits(value: string): string {
  const [int = "", fraction] = value.split(".");
  return int.replace(/\B(?=(\d{3})+$)/g, ",") + (fraction ? `.${fraction}` : "");
}

const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const short = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
/** 1,284 in full, and 12.9K from ten thousand. For figures and charts, not for records. */
export const compact = (n: number) => (Math.abs(n) < 10_000 ? plain : short).format(n);

/** count(1, "entry", "entries") is "1 entry". */
export const count = (n: number, one: string, many = `${one}s`) =>
  `${plain.format(n)} ${n === 1 ? one : many}`;

const and = new Intl.ListFormat(undefined, { type: "conjunction" });
export const list = (items: string[]) => and.format(items);
