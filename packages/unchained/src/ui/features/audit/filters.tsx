import { useQuery } from "@tanstack/react-query";
import { CalendarRange, X } from "lucide-react";
import {
  Button,
  Combobox,
  DateField,
  IconButton,
  Popover,
  Select,
  Toolbar,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { day } from "../../lib/format.ts";
import { GROUPS, type Group } from "./kinds.ts";

interface Options {
  people: { id: string; name: string; email: string }[];
  resources: { name: string; label: string }[];
}
export const FILTERS = ["person", "what", "resource", "record", "from", "to"] as const;
type Change = (changes: Record<string, string | null>) => void;

/** Turns what is in the page's address into what the API expects. */
export function queryOf(params: URLSearchParams): URLSearchParams {
  const query = new URLSearchParams();
  for (const key of ["person", "resource", "record", "from", "to"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const what = params.get("what");
  const group = what && Object.hasOwn(GROUPS, what) ? GROUPS[what as Group] : undefined;
  for (const kind of group?.kinds ?? []) query.append("kind", kind);
  return query;
}

const show = (date: string) => day.format(new Date(`${date}T00:00:00`));
function period(from: string | null, to: string | null) {
  if (from && to) return from === to ? show(from) : `${show(from)} to ${show(to)}`;
  if (from) return `Since ${show(from)}`;
  return to ? `Until ${show(to)}` : "Any time";
}

const Period = ({ params, onChange }: { params: URLSearchParams; onChange: Change }) => {
  const [from, to] = [params.get("from"), params.get("to")];
  return (
    <Popover title="Period" trigger={<Button icon={CalendarRange}>{period(from, to)}</Button>}>
      <div className="w-60 space-y-3 p-3">
        <DateField
          label="From"
          value={from ?? ""}
          {...(to ? { max: to } : {})}
          onChange={(v) => onChange({ from: v })}
        />
        <DateField
          label="To"
          hint="Days start and end in UTC."
          value={to ?? ""}
          {...(from ? { min: from } : {})}
          onChange={(v) => onChange({ to: v })}
        />
      </div>
    </Popover>
  );
};

export function AuditFilters({ params, onChange }: { params: URLSearchParams; onChange: Change }) {
  const options = useQuery({
    queryKey: ["audit", "options"],
    queryFn: () => api<Options>("audit/options"),
    staleTime: 60_000,
  });
  const person = options.data?.people.find((p) => p.id === params.get("person"));
  const record = params.get("record");
  return (
    <Toolbar>
      <div className="w-44 shrink-0">
        <Combobox
          aria-label="Person"
          placeholder="Anyone"
          value={person ? { value: person.id, label: person.name } : null}
          onChange={(c) => onChange({ person: c?.value ?? null })}
          options={(options.data?.people ?? []).map((p) => ({
            ...{ value: p.id, label: p.name, detail: p.email },
          }))}
        />
      </div>
      <div className="w-40 shrink-0">
        <Select
          aria-label="What happened"
          clearable
          placeholder="Everything"
          value={params.get("what")}
          onChange={(what) => onChange({ what })}
          options={Object.entries(GROUPS).map(([value, { label }]) => ({ value, label }))}
        />
      </div>
      <div className="w-36 shrink-0">
        <Select
          aria-label="Data"
          clearable
          placeholder="All data"
          value={params.get("resource")}
          onChange={(resource) => onChange({ resource, record: null })}
          options={(options.data?.resources ?? []).map((r) => ({ value: r.name, label: r.label }))}
        />
      </div>
      {record && (
        <Button tone="ghost" onClick={() => onChange({ record: null })}>
          Record #{record}
          <span className="sr-only">, remove</span>
        </Button>
      )}
      <Period params={params} onChange={onChange} />
      {FILTERS.some((key) => params.get(key)) && (
        <IconButton
          label="Clear all filters"
          icon={X}
          onClick={() => onChange(Object.fromEntries(FILTERS.map((key) => [key, null])))}
        />
      )}
    </Toolbar>
  );
}
