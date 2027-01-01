import {
  calendarDay,
  day,
  digits,
  moment,
  money,
  optionLabel,
  percent,
  time,
} from "../lib/format.ts";
import type { Column } from "../lib/types.ts";
import { Address, Picture } from "./address.tsx";
import { Badge } from "./badge.tsx";
import { Status } from "./status.tsx";

function amount(c: Column, text: string, record: Record<string, unknown> | undefined): string {
  const { format } = c;
  if (c.primary) return text;
  if (format === "percent" || format === "fraction") return percent(text, format === "fraction");
  if (typeof format !== "object") return digits(text);
  const fixed = /^[A-Z]{3}$/.test(format.currency);
  const code = fixed ? format.currency : record?.[format.currency];
  return code ? money(text, String(code), format.cents) : digits(text);
}

const text = (value: unknown) =>
  typeof value === "object" ? JSON.stringify(value) : String(value);

/** Shows a value from a record the way its column's type calls for. */
export function Value({
  column,
  value,
  record,
  exact = false,
}: {
  column?: Column | undefined;
  value: unknown;
  /** The record's other values: an amount can have its currency in another column. */
  record?: Record<string, unknown> | undefined;
  /** Also shows the time of day. Tables leave it out; details have room for it. */
  exact?: boolean;
}) {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) {
    return (
      <span className="text-ink-3">
        <span aria-hidden="true">–</span>
        <span className="sr-only">Empty</span>
      </span>
    );
  }
  const s = text(value);
  switch (column?.kind) {
    case "enum":
      return <Status value={s} label={optionLabel(column, s)} />;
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
      return <span className="tabular-nums">{amount(column, s, record)}</span>;
    case "list": {
      const called = (x: string) => (column.options ? optionLabel(column, x) : x);
      const items = [value].flat().map((x) => (x === null ? "–" : called(text(x))));
      if (!exact) return <>{items.join(", ")}</>;
      return (
        <span className="flex flex-wrap gap-1">
          {items.map((x, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a list can hold the same item twice
            <Badge key={i}>{x}</Badge>
          ))}
        </span>
      );
    }
    case "text":
      if (column.format === "url") return <Address text={s} />;
      if (column.format === "email") return <Address text={s} email />;
      if (column.format === "image") return <Picture column={column} text={s} large={exact} />;
      return <>{s}</>;
    default:
      return <>{s}</>;
  }
}
