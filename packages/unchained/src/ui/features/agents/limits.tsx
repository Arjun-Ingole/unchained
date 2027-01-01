import { Button, Checkbox, Select } from "../../components/index.ts";
import { count } from "../../lib/format.ts";

/** What an agent may do, and for how long. */
export interface Limits {
  resources: string[];
  canPropose: boolean;
  days: string;
}

/** The choices that are the same however an agent connects. */
export function LimitFields({
  value,
  onChange,
  resources,
}: {
  value: Limits;
  onChange: (value: Limits) => void;
  /** Everything this person can read, and so could share. */
  resources: { name: string; label: string }[];
}) {
  const all = value.resources.length === resources.length;
  const toggle = (name: string, on: boolean) =>
    onChange({
      ...value,
      resources: on ? [...value.resources, name] : value.resources.filter((x) => x !== name),
    });
  return (
    <>
      <fieldset>
        <legend className="sr-only">Can read</legend>
        <div className="mb-1.5 flex items-center justify-between">
          <span aria-hidden="true" className="font-medium text-ink-2">
            Can read
          </span>
          {resources.length > 1 && (
            <Button
              tone="ghost"
              size="sm"
              className="-mr-2"
              onClick={() =>
                onChange({ ...value, resources: all ? [] : resources.map((r) => r.name) })
              }
            >
              {all ? "Clear" : "Choose all"}
            </Button>
          )}
        </div>
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {resources.map((r) => (
            <Checkbox
              key={r.name}
              label={r.label}
              checked={value.resources.includes(r.name)}
              onChange={(on) => toggle(r.name, on)}
            />
          ))}
        </div>
      </fieldset>
      <Checkbox
        className="border-t border-line pt-4"
        label="Can propose changes"
        hint="A person approves each one before it happens."
        checked={value.canPropose}
        onChange={(canPropose) => onChange({ ...value, canPropose })}
      />
      <Select
        label="Access ends after"
        value={value.days}
        onChange={(days) => onChange({ ...value, days })}
        options={[1, 7, 30, 90].map((d) => ({ value: String(d), label: count(d, "day") }))}
      />
    </>
  );
}
