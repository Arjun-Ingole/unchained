import { toneIn } from "../../../core/status.ts";
import {
  Combobox,
  DateField,
  NumberField,
  Select,
  Status,
  TextareaField,
  TextField,
} from "../../components/index.ts";
import { optionLabel } from "../../lib/format.ts";
import type { Field } from "../../lib/types.ts";
import { ListInput } from "./list-input.tsx";
import { loadChoices } from "./titles.ts";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What to know about how the value is entered. */
function entered(f: Field): string | undefined {
  if (f.type === "datetime") return `Your local time, ${zone}`;
  if (f.type === "json") return "JSON";
  if (f.format === "fraction") return "As a fraction: 0.2 is 20%";
  if (typeof f.format === "object" && f.format.cents) {
    return "In the smallest unit, such as cents";
  }
  return undefined;
}

/** The right control for a field of an action. The value is always text. */
export function FieldInput({
  field: f,
  value,
  title,
  onChange,
  problem,
  hint,
  required,
  placeholder,
  disabled,
  long,
}: {
  field: Field;
  value: string;
  /** The title of the linked record that "value" is the key of. */
  title?: string | undefined;
  onChange: (value: string) => void;
  problem?: string | undefined;
  hint?: string | undefined;
  /** False marks it as optional. Undefined says nothing either way. */
  required?: boolean | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  /** Room for several lines. */
  long: boolean;
}) {
  const notes = [hint ?? f.help, entered(f)].filter(Boolean).map((x) => x?.replace(/\.$/, ""));
  const props = {
    id: `f-${f.name}`,
    label: f.label,
    error: problem,
    value,
    onChange,
    hint: notes.length > 1 ? `${notes.join(". ")}.` : (hint ?? f.help ?? notes[0]),
    ...{ required, placeholder, disabled },
  };
  if (f.link) {
    return (
      <Combobox
        {...props}
        placeholder={placeholder ?? "Search by name"}
        value={value ? { value, label: title ?? `#${value}` } : null}
        load={loadChoices(f.link)}
        onChange={(c) => onChange(c?.value ?? "")}
      />
    );
  }
  if (f.type === "list") return <ListInput {...props} field={f} />;
  if (f.options || f.type === "boolean") {
    const options = f.options?.map((o) => ({
      value: o,
      label: optionLabel(f, o),
      ...(f.tones ? { icon: <Status value={o} label="" tone={toneIn(f.tones, o)} /> } : {}),
    })) ?? [
      { value: "true", label: "Yes" },
      { value: "false", label: "No" },
    ];
    const select = { ...props, value: value || null, options };
    // Going back to "no value" only makes sense where the record can do without one.
    return f.nullable || required !== true ? (
      <Select {...select} clearable onChange={(v) => onChange(v ?? "")} />
    ) : (
      <Select {...select} onChange={onChange} />
    );
  }
  switch (f.type) {
    case "json":
      return <TextareaField {...props} rows={4} />;
    case "number":
      return <NumberField {...props} />;
    case "date":
      return <DateField {...props} />;
    case "datetime":
      return <DateField {...props} withTime />;
    default:
      return long ? <TextareaField {...props} rows={2} /> : <TextField {...props} />;
  }
}

const PROSE = /(^|_)(notes?|description|comments?|message|body|summary)$/;
/** One line isn't enough, or would silently join the lines that are already there. */
export const isLong = (f: Field, start: string) =>
  f.type === "longtext" ||
  f.type === "list" ||
  f.type === "json" ||
  (f.type === "text" && !f.options && (PROSE.test(f.name) || /\n|.{60}/.test(start)));
