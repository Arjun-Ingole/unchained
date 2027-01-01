import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { words } from "../lib/format.ts";
import { textDiff } from "../lib/text-diff.ts";
import type { Column } from "../lib/types.ts";
import { Icon } from "./icon.tsx";
import { Value } from "./value.tsx";

const isLong = (v: unknown) => typeof v === "string" && (v.length > 48 || v.includes("\n"));

/** Long text with only the changed words marked, or both versions if little stayed the same. */
function LongText({ from, to }: { from: unknown; to: unknown }) {
  const old = from == null ? "" : String(from);
  const now = to == null ? "" : String(to);
  const parts = old && now ? textDiff(old, now) : null;
  const removed = "mx-px rounded-sm bg-bad-soft text-bad decoration-1";
  const added = "mx-px rounded-sm bg-good-soft text-good no-underline";
  return (
    <div className="min-w-0 space-y-1 whitespace-pre-wrap break-words">
      {parts ? (
        parts.map((p, i) => {
          const key = `${i}${p.in}`;
          if (p.in === "both") return <span key={key}>{p.text}</span>;
          return p.in === "old" ? (
            <del key={key} className={removed}>
              {p.text}
            </del>
          ) : (
            <ins key={key} className={added}>
              {p.text}
            </ins>
          );
        })
      ) : (
        <>
          {old && <del className={`${removed} block w-fit px-1`}>{old}</del>}
          {now && <ins className={`${added} block w-fit px-1`}>{now}</ins>}
        </>
      )}
    </div>
  );
}

/** What a change did, one line per field: old value, then new value. */
export const Changes = ({
  changes,
  columns,
  show,
}: {
  changes: Record<string, { from: unknown; to: unknown }>;
  columns?: Column[] | undefined;
  /** Draws a value itself, e.g. the title of a linked record. Return null to leave it to us. */
  show?: (name: string, value: unknown, side: "from" | "to") => ReactNode;
}) => (
  <dl className="mt-1.5 space-y-1">
    {Object.entries(changes).map(([name, { from, to }]) => {
      const column = columns?.find((c) => c.name === name);
      const draw = (value: unknown, side: "from" | "to") =>
        show?.(name, value, side) ?? (
          <Value column={column} value={value} exact={column?.kind === "datetime"} />
        );
      const plain = !column || (column.kind === "text" && column.format !== "image");
      return (
        <div key={name} className="flex gap-3">
          <dt className="w-28 shrink-0 break-words text-ink-3">{column?.label ?? words(name)}</dt>
          <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
            {plain && (isLong(from) || isLong(to)) ? (
              <LongText from={from} to={to} />
            ) : (
              <>
                <span className="min-w-0 break-words text-ink-2">{draw(from, "from")}</span>
                <span className="sr-only">became</span>
                <Icon of={ArrowRight} className="size-3 text-ink-3" />
                <span className="min-w-0 break-words">{draw(to, "to")}</span>
              </>
            )}
          </dd>
        </div>
      );
    })}
  </dl>
);
