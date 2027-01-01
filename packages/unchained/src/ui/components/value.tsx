import { calendarDay, day, digits, moment, time } from "../lib/format.ts";
import type { Column } from "../lib/types.ts";
import { Status } from "./status.tsx";

/** Shows a value from a record the way its column's type calls for. */
export function Value({
  column,
  value,
  exact = false,
}: {
  column?: Column | undefined;
  value: unknown;
  /** Also shows the time of day. Tables leave it out; details have room for it. */
  exact?: boolean;
}) {
  if (value == null || value === "") {
    return (
      <span className="text-ink-3">
        <span aria-hidden="true">–</span>
        <span className="sr-only">Empty</span>
      </span>
    );
  }
  const s = typeof value === "object" ? JSON.stringify(value) : String(value);
  switch (column?.kind) {
    case "enum":
      return <Status value={s} />;
    case "boolean":
      return <>{value === true || s === "true" ? "Yes" : "No"}</>;
    case "date":
      return <span className="tabular-nums">{calendarDay(s)}</span>;
    case "datetime":
      return (
        <time dateTime={s} title={moment(s)} className="tabular-nums">
          {moment(s, exact ? time : day)}
        </time>
      );
    case "number":
      return <span className="tabular-nums">{column.primary ? s : digits(s)}</span>;
    default:
      return <>{s}</>;
  }
}
