import {
  Braces,
  Calendar,
  CircleDot,
  Clock,
  Hash,
  Link2,
  List,
  type LucideIcon,
  ToggleLeft,
  Type,
} from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import { cx, Icon } from "../../components/index.ts";
import type { Column } from "../../lib/types.ts";

const ICONS: Record<Column["kind"], LucideIcon> = {
  text: Type,
  number: Hash,
  boolean: ToggleLeft,
  date: Calendar,
  datetime: Clock,
  enum: CircleDot,
  json: Braces,
  list: List,
};

/** The first step of a new filter: type to find a column, arrow keys to move, Enter to pick. */
export function ColumnPicker({
  columns,
  onPick,
}: {
  columns: Column[];
  onPick: (column: Column) => void;
}) {
  const [term, setTerm] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const found = columns.filter((c) => c.label.toLowerCase().includes(term.trim().toLowerCase()));
  const current = found[Math.min(at, found.length - 1)];
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !found.length) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (by) {
      const next = (at + by + found.length) % found.length;
      setAt(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && current) onPick(current);
    else return;
    e.preventDefault();
  };
  return (
    <div className="w-56">
      <input
        role="combobox"
        aria-label="Filter by"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={current ? `${id}-${found.indexOf(current)}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={term}
        placeholder="Filter by"
        onChange={(e) => {
          setTerm(e.target.value);
          setAt(0);
        }}
        onKeyDown={keys}
        className="h-9 w-full border-b border-line bg-transparent px-3 outline-none pointer-coarse:text-[16px]"
      />
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label="Columns"
        className="max-h-72 overflow-y-auto p-1"
      >
        {found.map((c, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the input above handles the keys
          // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the input
          <div
            key={c.name}
            id={`${id}-${i}`}
            role="option"
            aria-selected={c === current}
            onMouseMove={() => setAt(i)}
            onClick={() => onPick(c)}
            className={cx("popup-item", c === current && "bg-active")}
          >
            <Icon of={c.link ? Link2 : ICONS[c.kind]} className="size-3.5 text-ink-3" />
            <span className="min-w-0 flex-1 truncate">{c.label}</span>
          </div>
        ))}
        {!found.length && <p className="px-2 py-2 text-ink-3">No such column</p>}
      </div>
    </div>
  );
}
