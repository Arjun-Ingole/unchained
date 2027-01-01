/*
 * Dates that move with the calendar, for filters such as "the last 90 days". The UI shares this
 * file, so it must not import anything that only runs on the server.
 *
 *   today          week           month          the first moment of this day, week or month
 *   today-90d      week+1w        month-1m       that, moved by days, weeks or months
 *
 * Like the periods in charts, days are counted in UTC and weeks start on Monday.
 */

const RELATIVE = /^(today|week|month)(?:([+-]\d{1,4})([dwm]))?$/;

export interface Relative {
  from: "today" | "week" | "month";
  /** Negative for the past. */
  by: number;
  unit: "d" | "w" | "m";
}

/** Null for anything else, such as a real date. */
export function parseRelative(text: string): Relative | null {
  const [, from, by = "0", unit = "d"] = RELATIVE.exec(text) ?? [];
  return from ? ({ from, by: Number(by), unit } as Relative) : null;
}

export const relativeText = ({ from, by, unit }: Relative): string =>
  by ? `${from}${by > 0 ? "+" : ""}${by}${unit}` : from;

/** The day it stands for now, as YYYY-MM-DD. */
export function dayOf({ from, by, unit }: Relative, now = new Date()): string {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (from === "week") at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7));
  if (from === "month") at.setUTCDate(1);
  if (unit === "m") {
    const day = at.getUTCDate();
    at.setUTCMonth(at.getUTCMonth() + by, 1);
    // A month after January 31 is the last day of February, not some day in March.
    const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
    at.setUTCDate(Math.min(day, last));
  } else at.setUTCDate(at.getUTCDate() + by * (unit === "w" ? 7 : 1));
  return at.toISOString().slice(0, 10);
}

/** A filter's value for a date or moment as the database takes it. */
export function resolveDate(text: string, kind: "date" | "datetime", now?: Date): string {
  const relative = parseRelative(text);
  if (!relative) return text;
  const day = dayOf(relative, now);
  return kind === "date" ? day : `${day}T00:00:00.000Z`;
}
