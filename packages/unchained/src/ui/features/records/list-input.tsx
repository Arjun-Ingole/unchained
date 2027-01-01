import { useState } from "react";
import { Checkbox, Chip, Field, Status, TextField } from "../../components/index.ts";
import { optionLabel } from "../../lib/format.ts";
import type { Field as FieldInfo } from "../../lib/types.ts";
import { itemsOf } from "./form.ts";

/** Edits a list: ticks for a fixed set of choices, otherwise one item at a time. */
export function ListInput({
  field: f,
  value,
  onChange,
  ...props
}: {
  field: FieldInfo;
  /** The items as JSON. Empty for no list at all. */
  value: string;
  onChange: (value: string) => void;
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  required?: boolean | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
}) {
  const [typed, setTyped] = useState("");
  const { placeholder, disabled = false, ...field } = props;
  const items = itemsOf(value);
  const save = (next: string[]) => onChange(JSON.stringify(next));
  if (f.options) {
    return (
      <Field {...field} optional={props.required === false}>
        <fieldset aria-label={f.label} disabled={disabled} className="space-y-1">
          {f.options.map((o) => (
            <Checkbox
              key={o}
              checked={items.includes(o)}
              onChange={(on) => save(on ? [...items, o] : items.filter((x) => x !== o))}
              label={<Status value={o} label={optionLabel(f, o)} />}
              disabled={disabled}
            />
          ))}
        </fieldset>
      </Field>
    );
  }
  const add = (text: string) => {
    const more = text.split("\n").filter((x) => x.trim() !== "");
    if (more.length) save([...items, ...more]);
    setTyped("");
  };
  return (
    <div className="space-y-1.5">
      <TextField
        {...field}
        disabled={disabled}
        placeholder={placeholder ?? "Type one and press Enter"}
        value={typed}
        onChange={setTyped}
        // What is still in the box counts as well, or it would be lost on saving.
        onBlur={() => add(typed)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && typed) {
            // Also with Mod, which would send the form without it.
            e.preventDefault();
            e.stopPropagation();
            add(typed);
          } else if (e.key === "Backspace" && !typed && items.length) save(items.slice(0, -1));
        }}
      />
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {items.map((x, i) => (
            <Chip
              // biome-ignore lint/suspicious/noArrayIndexKey: a list can hold the same item twice
              key={i}
              value={x}
              {...(disabled ? {} : { onRemove: () => save(items.filter((_, n) => n !== i)) })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
