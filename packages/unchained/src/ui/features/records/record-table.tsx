import { Lock } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  cx,
  Link,
  SelectAllTh,
  type Selection,
  SelectTd,
  Table,
  TableHead,
  Td,
  Th,
  Tr,
} from "../../components/index.ts";
import { words } from "../../lib/format.ts";
import type { Column, RecordView, Resource } from "../../lib/types.ts";
import { Cell, recordPath } from "./cell.tsx";
import type { List } from "./use-list.ts";

const align = (c: Column) => (c.kind === "number" && !c.link ? "right" : "left");
/** The title stays put when the other columns scroll sideways. */
const PINNED =
  "sm:sticky sm:left-0 bg-inherit group-data-scrolled/table:sm:shadow-[1px_0_0_var(--line)]";

const rowId = (i: number) => `row-${i}`;
/** Heights of what covers the list: its heading, and the bar for selected rows. */
const ABOVE = 34;
const BELOW = 68;

/** Scrolls the list, and only the list: scrollIntoView() with margins also moves the page. */
export function revealRow(i: number) {
  const row = document.getElementById(rowId(i));
  const box = row?.closest("[data-list]");
  if (!row || !box) return;
  const [at, view] = [row.getBoundingClientRect(), box.getBoundingClientRect()];
  const covered = box.querySelector("[data-list-end]") ? BELOW : 0;
  const over = view.top + ABOVE - at.top;
  const under = at.bottom - (view.bottom - covered);
  if (over > 0) box.scrollTop -= over;
  else if (under > 0) box.scrollTop += under;
}

export function RecordTable({
  resource: r,
  list,
  columns,
  selection,
  cursor,
  openId,
  onOpen,
}: {
  resource: Resource;
  list: List;
  columns: Column[];
  /** Left out when there is nothing to do with many records at once. */
  selection: Selection | null;
  cursor: number;
  openId: string | undefined;
  onOpen: (row: RecordView, index: number) => void;
}) {
  const title = r.columns.find((c) => c.name === r.title);
  // Phones have room for one column besides the title; the status says the most.
  const small = (columns.find((c) => c.kind === "enum") ?? columns[0])?.name;
  const box = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page starts at its top
  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
  }, [list.query]);
  const wide = (c: Column) => c.name !== small && "hidden sm:table-cell";
  return (
    <div
      ref={box}
      data-list=""
      onScroll={(e) => {
        const { dataset, scrollLeft } = e.currentTarget;
        if (scrollLeft > 0) dataset.scrolled = "";
        else delete dataset.scrolled;
      }}
      className="group/table min-h-0 flex-1 overflow-auto overscroll-contain"
    >
      <Table label={r.label} stale={list.page.isPlaceholderData}>
        <TableHead>
          {selection && <SelectAllTh selection={selection} total={list.rows.length} />}
          {!title && <Th className={cx(PINNED, "z-[1] !bg-panel")}>{words(r.singular)}</Th>}
          {(title ? [title, ...columns] : columns).map((c) => (
            <Th
              key={c.name}
              align={align(c)}
              sorted={list.sort === c.name ? list.dir : undefined}
              className={cx(c === title ? cx(PINNED, "z-[1] !bg-panel") : wide(c))}
              title={c.help}
              {...(c.sortable ? { onSort: (dir) => list.setSort(c.name, dir) } : {})}
            >
              {c.label}
              {c.sensitive && (
                <Lock className="ml-1 inline size-3 align-[-1px]" aria-label="Hidden in lists" />
              )}
            </Th>
          ))}
        </TableHead>
        <tbody>
          {list.rows.map((row, i) => {
            const name = row.title;
            const chosen = !!selection?.selected.has(row.id);
            const current = row.id === openId;
            const at = !openId && i === cursor;
            return (
              <Tr
                key={row.id}
                id={rowId(i)}
                current={current}
                cursor={at}
                selected={chosen}
                onOpen={() => onOpen(row, i)}
                className={cx(!chosen && !current && !at && "bg-panel")}
              >
                {selection && <SelectTd selection={selection} id={row.id} label={name} />}
                <Td
                  className={cx("font-medium", PINNED)}
                  title={name.length > 30 ? name : undefined}
                >
                  <Link
                    to={`${recordPath(r.name, row.id)}${location.search}`}
                    className="rounded-sm"
                  >
                    {name}
                  </Link>
                </Td>
                {columns.map((c) => {
                  const value = row.values[c.name];
                  const long = typeof value === "string" && value.length > 30;
                  return (
                    <Td
                      key={c.name}
                      align={align(c)}
                      title={long ? value : undefined}
                      className={cx("text-ink-2", wide(c))}
                    >
                      <Cell column={c} value={value} link={row.links[c.name]} record={row.values} />
                    </Td>
                  );
                })}
              </Tr>
            );
          })}
        </tbody>
      </Table>
      {/* So the bar never covers the last row. */}
      {!!selection?.selected.size && <div data-list-end="" className="h-16" />}
    </div>
  );
}
