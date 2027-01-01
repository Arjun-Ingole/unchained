type Interval = "day" | "week" | "month";

const DAY = 86_400_000;
const utc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" });
const FORMATS = {
  day: utc({ day: "numeric", month: "short" }),
  dayAndYear: utc({ day: "numeric", month: "short", year: "numeric" }),
  month: utc({ month: "short", year: "numeric" }),
};

function next(date: Date, interval: Interval): Date {
  if (interval === "month") {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  }
  return new Date(date.getTime() + (interval === "week" ? 7 : 1) * DAY);
}

/**
 * Puts values on an even time axis. The server only returns periods that have records, and
 * leaving the others out would draw a line straight across them. `empty` is their value: 0 for
 * counts and totals, null where there is nothing to measure.
 */
export function timeline(
  rows: { group: string | null; value: string | null }[],
  interval: Interval,
  empty: number | null,
): { labels: string[]; values: (number | null)[] } {
  const found = new Map<string, number | null>();
  for (const r of rows) {
    if (r.group) found.set(r.group, r.value === null ? empty : Number(r.value));
  }
  const periods = [...found.keys()].sort();
  const [first, last] = [periods[0], periods.at(-1)];
  if (!first || !last) return { labels: [], values: [] };
  const years = first.slice(0, 4) !== last.slice(0, 4);
  const format = FORMATS[interval === "month" ? "month" : years ? "dayAndYear" : "day"];
  const labels: string[] = [];
  const values: (number | null)[] = [];
  const end = new Date(last);
  // A typo such as the year 2207 in one record must not freeze the page.
  for (let at = new Date(first); at <= end && labels.length < 1000; at = next(at, interval)) {
    labels.push(format.format(at));
    const value = found.get(at.toISOString().slice(0, 10));
    values.push(value === undefined ? empty : value);
  }
  return { labels, values };
}
