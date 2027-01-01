import { Copy, Info, Lock } from "lucide-react";
import { cx, Icon, IconButton, Tooltip } from "../../components/index.ts";
import type { RecordView, Resource } from "../../lib/types.ts";
import { Cell, isMasked } from "./cell.tsx";
import { copy } from "./copy.ts";

/** Everything this person may see of a record, except its title, which is the heading. */
export const RecordFields = ({
  resource: r,
  record,
  roomy,
}: {
  resource: Resource;
  record: RecordView;
  roomy: boolean;
}) => (
  <dl>
    {r.columns
      // A title that is a link stays, as the way to the record it points to.
      .filter((c) => c.name !== r.title || c.link)
      // Rarely what someone came for.
      .toSorted((a, b) => Number(a.primary) - Number(b.primary))
      .map((c) => {
        const value = record.values[c.name];
        const plain = value != null && value !== "" && !isMasked(c, value);
        const copyable = plain && (c.kind === "text" || c.kind === "number");
        return (
          <div
            key={c.name}
            className={cx(
              "group -mx-2 grid min-h-7 items-start gap-x-3 rounded-md px-2 py-1 hover:bg-hover",
              roomy ? "grid-cols-[120px_1fr] sm:grid-cols-[180px_1fr]" : "grid-cols-[120px_1fr]",
            )}
          >
            <dt className="flex items-center gap-1.5 break-words text-ink-3">
              {c.label}
              {c.help && (
                <Tooltip label={c.help}>
                  <button type="button" aria-label={`About ${c.label}`} className="rounded-full">
                    <Icon of={Info} className="size-3" />
                  </button>
                </Tooltip>
              )}
              {c.sensitive && <Lock className="size-3 shrink-0" aria-label="Sensitive" />}
            </dt>
            <dd className="relative min-w-0 whitespace-pre-wrap break-words pointer-fine:pr-7">
              <Cell
                column={c}
                value={value}
                link={record.links[c.name]}
                record={record.values}
                exact
              />
              {copyable && (
                <IconButton
                  label={`Copy ${c.label}`}
                  icon={Copy}
                  size="sm"
                  onClick={() => copy(record.links[c.name]?.id ?? String(value), c.label)}
                  className="!absolute -top-0.5 right-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:hidden"
                />
              )}
            </dd>
          </div>
        );
      })}
  </dl>
);
