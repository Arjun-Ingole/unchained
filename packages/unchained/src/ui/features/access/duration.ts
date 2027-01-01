import { count } from "../../lib/format.ts";

/** "for 8 hours", "for 7 days", or "until an admin removes it". */
export const hoursText = (hours: number | null) =>
  hours === null
    ? "until an admin removes it"
    : hours >= 24 && hours % 24 === 0
      ? `for ${count(hours / 24, "day")}`
      : `for ${count(hours, "hour")}`;
