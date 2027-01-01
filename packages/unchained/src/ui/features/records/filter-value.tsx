import { Check } from "lucide-react";
import type { Operator } from "../../../core/filters.ts";
import {
  Checkbox,
  Chip,
  Combobox,
  DateField,
  Icon,
  NumberField,
  Status,
  TextField,
} from "../../components/index.ts";
import { optionLabel } from "../../lib/format.ts";
import type { Column } from "../../lib/types.ts";
import type { Titles } from "./filters.ts";
import { fromLocal, toLocal } from "./form.ts";
import { loadChoices } from "./titles.ts";

/** Several values in one text box are separated by commas. */
const SEPARATOR = /\s*,\s*/;

/** One line per option. Ticking applies at once, without a button. */
export function Options({
  column: c,
  chosen,
  many,
  onChange,
}: {
  column: Column;
  chosen: string[];
  many: boolean;
  onChange: (chosen: string[]) => void;
}) {
  const options = c.kind === "boolean" ? ["true", "false"] : (c.options ?? []);
  const label = (o: string) => {
    if (c.kind === "boolean") return o === "true" ? "Yes" : "No";
    return <Status value={o} label={optionLabel(c, o)} />;
  };
  return (
    <div className="-mx-1 max-h-64 overflow-y-auto">
      {options.map((o) => {
        const on = chosen.includes(o);
        if (many) {
          return (
            <Checkbox
              key={o}
              checked={on}
              onChange={() => onChange(on ? chosen.filter((x) => x !== o) : [...chosen, o])}
              label={label(o)}
              className="min-h-control items-center rounded-md px-2 py-0.5 hover:bg-active"
            />
          );
        }
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            onClick={() => onChange([o])}
            className="flex min-h-control w-full items-center justify-between rounded-md px-2 text-left hover:bg-active"
          >
            {label(o)}
            {on && <Icon of={Check} className="size-3.5 text-ink-2" />}
          </button>
        );
      })}
    </div>
  );
}

/** Picks linked records by name. With "many", each choice is added to a list. */
function LinkValue({
  link,
  values,
  many,
  titles,
  onChange,
}: {
  link: string;
  values: string[];
  many: boolean;
  titles: Titles;
  onChange: (values: string[]) => void;
}) {
  const title = (id: string) => titles[link]?.[id] ?? `#${id}`;
  const [first] = values;
  return (
    <div className="space-y-2">
      <Combobox
        aria-label="Record"
        value={!many && first ? { value: first, label: title(first) } : null}
        load={loadChoices(link)}
        onChange={(c) => {
          if (many) onChange(c && !values.includes(c.value) ? [...values, c.value] : values);
          else onChange(c ? [c.value] : []);
        }}
      />
      {many && values.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {values.map((v) => (
            <Chip
              key={v}
              value={title(v)}
              onRemove={() => onChange(values.filter((x) => x !== v))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The box for the value of a filter, whatever its column and operator need. */
export function FilterValue({
  column: c,
  op,
  values,
  titles,
  onChange,
}: {
  column: Column;
  op: Operator;
  values: string[];
  titles: Titles;
  onChange: (values: string[]) => void;
}) {
  const many = op === "in";
  const [value = ""] = values;
  const one = (v: string) => onChange([v]);
  if (c.link) return <LinkValue link={c.link} {...{ values, many, titles, onChange }} />;
  if (many) {
    return (
      <TextField
        aria-label="Values"
        hint="Separate values with commas."
        label="Any of"
        value={values.join(", ")}
        onChange={(v) => onChange(v.split(SEPARATOR))}
      />
    );
  }
  if (c.kind === "number") return <NumberField aria-label="Value" value={value} onChange={one} />;
  if (c.kind === "date") return <DateField aria-label="Date" value={value} onChange={one} />;
  if (c.kind === "datetime") {
    return (
      <DateField
        aria-label="Date and time"
        withTime
        value={toLocal(value)}
        onChange={(v) => one(v && fromLocal(v))}
      />
    );
  }
  return <TextField aria-label="Value" value={value} onChange={one} maxLength={1000} />;
}
