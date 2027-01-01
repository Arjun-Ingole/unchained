import { useState } from "react";
import { parseRelative, relativeText } from "../../../core/when.ts";
import { DateField, NumberField, Select } from "../../components/index.ts";
import { relativeDay } from "./filters.ts";
import { fromLocal, toLocal } from "./form.ts";

const FIXED = ["today", "week", "month"];
const DAYS = 30;

/** How a value is chosen: a date, one of the fixed days, or a number of days from today. */
function wayOf(value: string): string {
  const r = parseRelative(value);
  if (!r) return "date";
  if (!r.by) return r.from;
  if (r.from === "today" && r.unit === "d") return r.by < 0 ? "ago" : "ahead";
  return value;
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A date to filter by, or one that moves with the calendar, such as 90 days ago. */
export function FilterDate({
  withTime,
  value,
  onChange,
}: {
  withTime: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const [way, setWay] = useState(wayOf(value));
  const days = (n: string) => {
    const by = Number(n) * (way === "ago" ? -1 : 1);
    onChange(/^\d{1,4}$/.test(n) ? relativeText({ from: "today", by, unit: "d" }) : "");
  };
  const choose = (next: string) => {
    setWay(next);
    if (next === "date") onChange("");
    else if (next === "ago") onChange(`today-${DAYS}d`);
    else if (next === "ahead") onChange(`today+${DAYS}d`);
    else onChange(next);
  };
  const r = parseRelative(value);
  // One that only a definition or an address can have still has to say what it is.
  const other = [...FIXED, "ago", "ahead", "date"].includes(way) ? [] : [way];
  return (
    <div className="space-y-2.5">
      <Select
        aria-label="Which day"
        value={way}
        onChange={choose}
        options={[
          { value: "date", label: withTime ? "A date and time" : "A date" },
          { value: "ago", label: "Days ago" },
          { value: "ahead", label: "Days from now" },
          ...[...FIXED, ...other].map((x) => ({ value: x, label: capital(relativeDay(x) ?? x) })),
        ]}
      />
      {way === "date" &&
        (withTime ? (
          <DateField
            aria-label="Date and time"
            withTime
            value={r ? "" : toLocal(value)}
            onChange={(v) => onChange(v && fromLocal(v))}
          />
        ) : (
          <DateField aria-label="Date" value={r ? "" : value} onChange={onChange} />
        ))}
      {(way === "ago" || way === "ahead") && (
        <NumberField aria-label="Days" value={r ? String(Math.abs(r.by)) : ""} onChange={days} />
      )}
      {way !== "date" && <p className="text-small text-ink-3">Days start at midnight UTC.</p>}
    </div>
  );
}
