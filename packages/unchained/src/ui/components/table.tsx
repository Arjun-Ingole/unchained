import { ArrowDown, ArrowUp } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { Checkbox } from "./checkbox.tsx";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";

/** Put it straight inside the scrolling element, so its header can stick to the top. */
export const Table = ({
  label,
  stale,
  className,
  ...props
}: ComponentProps<"table"> & {
  label: string;
  /** Dims old rows while new ones load, instead of blanking the table. */
  stale?: boolean;
}) => (
  <table
    aria-label={label}
    aria-busy={stale || undefined}
    {...props}
    className={cx(
      "w-full border-separate border-spacing-0 transition-opacity",
      stale && "opacity-60",
      className,
    )}
  />
);

export const TableHead = ({ children }: { children: ReactNode }) => (
  <thead className="sticky top-0 z-10 bg-panel">
    <tr>{children}</tr>
  </thead>
);

type Align = "left" | "right";
const cell = "px-2.5 first:pl-4 last:pr-4";

export type Direction = "asc" | "desc";

/** A column heading. With "onSort" it is a button; "sorted" shows the current direction. */
export const Th = ({
  children,
  align = "left",
  sorted,
  onSort,
  className,
  ...props
}: ComponentProps<"th"> & {
  align?: Align;
  sorted?: Direction | undefined;
  onSort?: (next: Direction) => void;
}) => (
  <th
    scope="col"
    aria-sort={sorted && (sorted === "asc" ? "ascending" : "descending")}
    {...props}
    className={cx(
      "h-8 whitespace-nowrap border-b border-line text-small font-normal text-ink-3",
      cell,
      align === "right" ? "text-right" : "text-left",
      className,
    )}
  >
    {onSort ? (
      <button
        type="button"
        onClick={() => onSort(sorted === "asc" ? "desc" : "asc")}
        className={cx(
          "group -mx-1 inline-flex h-6 items-center gap-1 rounded px-1 hover:text-ink",
          // The arrow sits on the inside, so numbers line up with their heading.
          align === "right" && "flex-row-reverse",
          sorted && "font-medium text-ink-2",
        )}
      >
        {children}
        <Icon
          of={sorted === "desc" ? ArrowDown : ArrowUp}
          className={cx("size-3", !sorted && "opacity-0 group-hover:opacity-60")}
        />
      </button>
    ) : (
      children
    )}
  </th>
);

/**
 * A row. "onOpen" makes the whole row clickable, but also put a real link in the first cell for
 * the keyboard and for opening in a new tab.
 */
export const Tr = ({
  current,
  cursor,
  selected,
  onOpen,
  className,
  ...props
}: ComponentProps<"tr"> & {
  /** The record that is open next to the table. */
  current?: boolean;
  /** Where j and k have moved to. */
  cursor?: boolean;
  selected?: boolean | undefined;
  onOpen?: () => void;
}) => (
  <tr
    data-cursor={cursor || undefined}
    data-selected={selected || undefined}
    {...props}
    onClick={(e) => {
      // Let links, boxes and buttons in the row do their own thing, and allow selecting text.
      if ((e.target as Element).closest("a, button, input, label")) return;
      if (!getSelection()?.toString()) onOpen?.();
    }}
    className={cx(
      "group/row",
      selected ? "bg-accent-soft" : current ? "bg-active" : cursor ? "bg-hover" : "hover:bg-hover",
      cursor && "[&>:first-child]:shadow-[inset_2px_0_0_var(--focus)]",
      className,
    )}
  />
);

export const Td = ({
  align = "left",
  className,
  ...props
}: ComponentProps<"td"> & { align?: Align }) => (
  <td
    {...props}
    className={cx(
      "h-row max-w-64 truncate border-b border-line/60",
      cell,
      align === "right" && "text-right tabular-nums",
      className,
    )}
  />
);

/** Which rows are ticked. Shift-click ticks everything between two rows. */
export function useSelection(ids: string[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const last = useRef<string | null>(null);
  const shown = ids.join("\n");
  // Rows that are no longer listed can't be seen, so they must not stay selected.
  useEffect(() => {
    const listed = new Set(shown.split("\n"));
    setSelected((s) => ([...s].every((id) => listed.has(id)) ? s : s.intersection(listed)));
  }, [shown]);
  return {
    selected,
    clear: () => setSelected(new Set()),
    /** Selects exactly these, e.g. the ones that failed. */
    set: (only: string[]) => setSelected(new Set(only)),
    toggle: (id: string, range = false) => {
      const on = !selected.has(id);
      const from = range && last.current ? ids.indexOf(last.current) : -1;
      const to = ids.indexOf(id);
      const changed = from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      const next = new Set(selected);
      for (const x of changed) on ? next.add(x) : next.delete(x);
      last.current = id;
      setSelected(next);
    },
    toggleAll: () => setSelected(selected.size === ids.length ? new Set() : new Set(ids)),
  };
}
export type Selection = ReturnType<typeof useSelection>;

const narrow = "w-8 pl-4 pr-0";

export const SelectAllTh = ({ selection: s, total }: { selection: Selection; total: number }) => (
  <Th className={narrow}>
    <span className="flex">
      <Checkbox
        aria-label="Select all rows"
        checked={total > 0 && s.selected.size === total}
        indeterminate={s.selected.size > 0 && s.selected.size < total}
        disabled={!total}
        onChange={s.toggleAll}
      />
    </span>
  </Th>
);

/** The box shows when you point at the row, reach it with Tab, or have anything selected. */
export const SelectTd = ({
  selection: s,
  id,
  label,
}: {
  selection: Selection;
  id: string;
  /** The record's title. */
  label: string;
}) => (
  <Td className={narrow}>
    <span
      className={cx(
        "flex",
        !s.selected.size &&
          "pointer-fine:opacity-0 pointer-fine:focus-within:opacity-100 pointer-fine:group-hover/row:opacity-100 pointer-fine:group-data-cursor/row:opacity-100",
      )}
    >
      <Checkbox
        aria-label={`Select ${label}`}
        checked={s.selected.has(id)}
        onChange={(_, e) => s.toggle(id, (e.nativeEvent as MouseEvent).shiftKey)}
      />
    </span>
  </Td>
);
