import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { inSentence } from "../../../core/words.ts";
import { Changes, Icon, Segmented } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { optionLabel, relative } from "../../lib/format.ts";
import type { AuditEntry, Field, FullRecord, Resource } from "../../lib/types.ts";
import { Cell } from "./cell.tsx";
import { changesBetween, itemsOf, type Values } from "./form.ts";

/** What happened to a record between opening a form and sending it. */
export interface Clash {
  before: FullRecord;
  now: FullRecord;
  /** What the person had typed into fields that someone else changed as well. */
  mine: Values;
  /** The same fields as they are now. */
  theirs: Values;
  /** The action can't be used any more. */
  gone: boolean;
}

/** Who made the latest change, if the log knows. Changes made outside the app aren't in it. */
function useLastChange(resource: string, record: FullRecord) {
  const q = useQuery({
    queryKey: ["history", resource, record.id, record.version],
    queryFn: () => api<AuditEntry[]>(`r/${resource}/${encodeURIComponent(record.id)}/history`),
  });
  return q.data?.find((e) => e.kind === "succeeded" && e.changes);
}

const SHORT = 24;
/** The value next to its choice, if it says something and fits. */
function shown(f: Field, values: Values): string {
  const value = values[f.name] ?? "";
  if (f.link || value.length > SHORT || value.includes("\n")) return "";
  if (f.type === "list") return `: ${itemsOf(value).join(", ") || "empty"}`;
  return `: ${value === "" ? "empty" : f.options ? optionLabel(f, value) : value}`;
}

/** Shows what someone else changed, and asks whose value to keep where both did. */
export function ConflictNotice({
  resource: r,
  clash,
  fields,
  values,
  actionLabel,
  onPick,
}: {
  resource: Resource;
  clash: Clash;
  fields: Field[];
  values: Values;
  actionLabel: string;
  onPick: (field: string, value: string) => void;
}) {
  const last = useLastChange(r.name, clash.now);
  const changes = changesBetween(clash.before.values, clash.now.values);
  const count = Object.keys(changes).length;
  const both = fields.filter((f) => f.name in clash.mine);
  const who = last ? `${last.actor.name} changed this ${relative(last.at)}` : "This was changed";
  return (
    <section
      role="alert"
      aria-label="This record changed"
      className="rounded-lg bg-warn-soft px-3.5 py-3"
    >
      <p className="flex gap-2 font-medium">
        <Icon of={TriangleAlert} className="mt-0.5 size-4 text-warn" />
        {who}, while you had it open.
      </p>
      <div className="pl-6">
        <p className="text-ink-2">
          {clash.gone
            ? `“${actionLabel}” isn't possible any more.`
            : both.length
              ? "Nothing was saved. You both changed the same field, so choose which value to keep."
              : "Nothing was saved. Check that your change still makes sense, then send it again."}
        </p>
        {count ? (
          <Changes
            changes={changes}
            columns={r.columns}
            show={(name, value, side) => {
              const link = (side === "from" ? clash.before : clash.now).links[name];
              const column = r.columns.find((c) => c.name === name);
              return link ? (
                link.title
              ) : (
                <Cell column={column} value={value} exact={column?.kind === "datetime"} />
              );
            }}
          />
        ) : (
          <p className="mt-1 text-ink-3">The change was in a field you can't see.</p>
        )}
        {!clash.gone &&
          both.map((f) => (
            <div key={f.name} className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-ink-2">{f.label}</span>
              <Segmented
                label={`Which ${inSentence(f.label)} to keep`}
                value={values[f.name] === clash.theirs[f.name] ? "theirs" : "mine"}
                onChange={(pick) => onPick(f.name, clash[pick][f.name] ?? "")}
                options={[
                  { value: "mine", label: `Keep mine${shown(f, clash.mine)}` },
                  { value: "theirs", label: `Use theirs${shown(f, clash.theirs)}` },
                ]}
              />
            </div>
          ))}
      </div>
    </section>
  );
}
