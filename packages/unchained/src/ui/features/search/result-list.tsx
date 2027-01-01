import { FileText, type LucideIcon } from "lucide-react";
import type { KeyboardEvent, Ref } from "react";
import type { Found } from "../../../core/search.ts";
import { cx, Icon, Kbd } from "../../components/index.ts";
import type { Me } from "../../lib/types.ts";
import type { Searching } from "./use-search.ts";

/** One thing that can be picked: a page, a command or a record. */
export interface Result {
  id: string;
  group: string;
  label: string;
  /** Why it was found, if its name doesn't show that. */
  detail?: string | undefined;
  icon: LucideIcon;
  keys?: string | undefined;
  run: () => void;
}

/** Found records as results. Whatever matches in full comes first, in a group of its own. */
export function recordResults(
  me: Me,
  { found, open }: Searching,
): { exact: Result[]; rest: Result[] } {
  const label = (f: Found) => me.resources.find((r) => r.name === f.resource)?.label ?? f.resource;
  const result = (f: Found): Result => ({
    id: `${f.resource}/${f.id}`,
    group: f.exact ? "Exact match" : label(f),
    label: f.title,
    detail:
      [f.by && `${f.by.label} ${f.by.value}`, f.exact && label(f)].filter(Boolean).join(" · ") ||
      undefined,
    icon: FileText,
    run: () => open(f),
  });
  return {
    exact: found.filter((f) => f.exact).map(result),
    rest: found.filter((f) => !f.exact).map(result),
  };
}

/** Moves through results with the arrow keys and picks with Enter. Returns true if it did. */
export function resultKeys(
  e: KeyboardEvent,
  at: number,
  total: number,
  act: { move: (to: number) => void; pick: () => void },
): boolean {
  if (e.nativeEvent.isComposing || !total) return false;
  if (e.key === "ArrowDown") act.move((at + 1) % total);
  else if (e.key === "ArrowUp") act.move((at - 1 + total) % total);
  else if (e.key === "Enter") act.pick();
  else return false;
  e.preventDefault();
  return true;
}

const optionId = (id: string, i: number) => `${id}-${i}`;
/** What ties a text box to the list under it. The focus stays in the box. */
export const comboboxProps = (id: string, at: number, total: number) =>
  ({
    role: "combobox",
    "aria-expanded": total > 0,
    "aria-controls": `${id}-list`,
    "aria-activedescendant": total ? optionId(id, at) : undefined,
    autoComplete: "off",
    spellCheck: false,
  }) as const;

export function showOption(id: string, at: number) {
  document.getElementById(optionId(id, at))?.scrollIntoView({ block: "nearest" });
}

export const ResultList = ({
  id,
  results,
  at,
  onPoint,
  onPick,
  listRef,
  className,
}: {
  id: string;
  results: Result[];
  at: number;
  onPoint: (at: number) => void;
  onPick: (r: Result) => void;
  listRef?: Ref<HTMLDivElement>;
  className?: string;
}) => (
  <div ref={listRef} id={`${id}-list`} role="listbox" aria-label="Results" className={className}>
    {results.map((r, i) => (
      <div key={r.id}>
        {results[i - 1]?.group !== r.group && (
          <p className="px-2.5 pb-1 pt-2 text-small text-ink-3">{r.group}</p>
        )}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the text box handles the keys */}
        {/* biome-ignore lint/a11y/useFocusableInteractive: focus stays in the text box */}
        <div
          id={optionId(id, i)}
          role="option"
          aria-selected={i === at}
          onMouseMove={() => onPoint(i)}
          onClick={() => onPick(r)}
          className={cx(
            "flex h-[calc(var(--control)+6px)] items-center gap-2.5 rounded-md px-2.5",
            i === at && "bg-active",
          )}
        >
          <Icon of={r.icon} className="size-4 text-ink-3" />
          <span className={cx("min-w-0 truncate", r.detail ? "shrink-0 max-w-[60%]" : "flex-1")}>
            {r.label}
          </span>
          {r.detail && <span className="min-w-0 flex-1 truncate text-ink-3">{r.detail}</span>}
          {r.keys && <Kbd keys={r.keys} />}
        </div>
      </div>
    ))}
  </div>
);
