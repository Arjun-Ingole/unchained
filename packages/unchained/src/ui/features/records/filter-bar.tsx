import { Columns3, ListFilter } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  Chip,
  cx,
  Menu,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuToggle,
  Popover,
  Toolbar,
} from "../../components/index.ts";
import { useCommands } from "../../lib/commands.ts";
import { optionLabel } from "../../lib/format.ts";
import type { Column, Resource } from "../../lib/types.ts";
import { ColumnPicker } from "./column-picker.tsx";
import type { Columns } from "./columns.ts";
import { FilterEditor } from "./filter-editor.tsx";
import {
  describe,
  type FilterItem,
  linkedKeys,
  type Titles,
  withItem,
  withoutItem,
} from "./filters.ts";
import { useTitles } from "./titles.ts";
import type { List } from "./use-list.ts";

const MAX_QUICK = 5;

function FilterChip({
  item,
  column,
  columns,
  titles,
  items,
  onChange,
}: {
  item: FilterItem;
  column: Column | undefined;
  columns: Column[];
  titles: Titles;
  items: FilterItem[];
  onChange: (items: FilterItem[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const text = describe(item, columns, titles);
  const remove = () => onChange(withoutItem(items, item));
  // A column this person can't see can only be taken out again.
  if (!column) return <Chip {...text} onRemove={remove} />;
  return (
    <Popover
      title={`Change the filter on ${text.label}`}
      open={open}
      onOpenChange={setOpen}
      trigger={<Chip {...text} onRemove={remove} aria-haspopup="dialog" />}
    >
      <FilterEditor
        column={column}
        item={item}
        titles={titles}
        onApply={(next) => onChange(next ? withItem(items, next, item) : withoutItem(items, item))}
        onDone={() => setOpen(false)}
      />
    </Popover>
  );
}

function AddFilter({
  group,
  columns,
  items,
  titles,
  onChange,
}: {
  /** The heading of its shortcut. */
  group: string;
  columns: Column[];
  items: FilterItem[];
  titles: Titles;
  onChange: (items: FilterItem[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [column, setColumn] = useState<Column | null>(null);
  // While options are being ticked, each tick replaces what the one before it added.
  const [added, setAdded] = useState<FilterItem | null>(null);
  const toggle = (next: boolean) => {
    setOpen(next);
    if (next) {
      setColumn(null);
      setAdded(null);
    }
  };
  useCommands([{ label: "Filter", group, keys: "f", icon: ListFilter, run: () => toggle(true) }]);
  const apply = (next: FilterItem | null) => {
    const before = added ?? undefined;
    setAdded(next);
    if (next) onChange(withItem(items, next, before));
    else if (before) onChange(withoutItem(items, before));
  };
  return (
    <Popover
      title="Add a filter"
      open={open}
      onOpenChange={toggle}
      trigger={
        <Button size="sm" tone="ghost" icon={ListFilter} keys={items.length ? undefined : "f"}>
          Filter
        </Button>
      }
    >
      {column ? (
        <FilterEditor
          key={column.name}
          column={column}
          titles={titles}
          onApply={apply}
          onDone={() => toggle(false)}
          onBack={() => setColumn(null)}
        />
      ) : (
        <ColumnPicker columns={columns} onPick={setColumn} />
      )}
    </Popover>
  );
}

/** The most used filter, one press away. Other conditions on the same column give way to it. */
function Quick({ column: c, list }: { column: Column; list: List }) {
  const own = list.items.filter((x) => x.column === c.name);
  const current = own.length === 0 ? "" : isQuick(own, c) ? own[0]?.value : null;
  const others = list.items.filter((x) => x.column !== c.name);
  return (
    <fieldset aria-label={c.label} className="-ml-2 flex">
      {["", ...(c.options ?? [])].map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={current === o}
          onClick={() =>
            list.setItems(o ? [{ column: c.name, op: "is", value: o }, ...others] : others)
          }
          className={cx(
            "h-control-sm whitespace-nowrap rounded-md px-2",
            current === o ? "bg-active font-medium text-ink" : "text-ink-2 hover:text-ink",
          )}
        >
          {o ? optionLabel(c, o) : "All"}
        </button>
      ))}
    </fieldset>
  );
}
const isQuick = (own: FilterItem[], c: Column) =>
  own.length === 1 && own[0]?.op === "is" && !!c.options?.includes(own[0].value as string);

const ColumnMenu = ({ columns }: { columns: Columns }) => (
  <Menu
    align="end"
    trigger={
      <Button size="sm" tone="ghost" icon={Columns3} aria-label="Columns">
        <span className="max-sm:hidden">Columns</span>
      </Button>
    }
  >
    <MenuGroup label="Show in the list">
      {columns.optional.map((c) => (
        <MenuToggle key={c.name} checked={columns.isOn(c)} onChange={(on) => columns.toggle(c, on)}>
          {c.label}
        </MenuToggle>
      ))}
    </MenuGroup>
    {columns.changed && (
      <>
        <MenuSeparator />
        <MenuItem onSelect={columns.reset}>Back to the usual columns</MenuItem>
      </>
    )}
  </Menu>
);

/** Quick choices, the active filters and the column menu, above the list. */
export function FilterBar({
  resource: r,
  list,
  columns,
  views,
}: {
  resource: Resource;
  list: List;
  columns: Columns;
  /** The menu of named views, next to the one for columns. */
  views: ReactNode;
}) {
  const { items } = list;
  const titles = useTitles(linkedKeys(items, r.columns));
  const filterable = r.columns
    .filter((c) => c.operators.length)
    .toSorted((a, b) => Number(a.primary) - Number(b.primary));
  const quick = filterable.find((c) => c.kind === "enum" && (c.options?.length ?? 0) <= MAX_QUICK);
  const own = items.filter((x) => x.column === quick?.name);
  const chips = quick && isQuick(own, quick) ? items.filter((x) => !own.includes(x)) : items;
  return (
    <Toolbar
      end={
        <>
          {views}
          <ColumnMenu columns={columns} />
        </>
      }
    >
      {quick && (
        <>
          <Quick column={quick} list={list} />
          <span aria-hidden="true" className="h-4 w-px bg-line max-sm:hidden" />
        </>
      )}
      {chips.map((item, i) => (
        <FilterChip
          // biome-ignore lint/suspicious/noArrayIndexKey: a key that holds the operator would close the popover in which it is being changed
          key={`${item.column} ${i}`}
          item={item}
          column={filterable.find((c) => c.name === item.column)}
          columns={r.columns}
          titles={titles}
          items={items}
          onChange={list.setItems}
        />
      ))}
      <AddFilter
        group={r.label}
        columns={filterable}
        items={items}
        titles={titles}
        onChange={list.setItems}
      />
      {chips.length > 0 && (
        <Button size="sm" tone="ghost" onClick={() => list.setItems([])}>
          Clear
        </Button>
      )}
    </Toolbar>
  );
}
