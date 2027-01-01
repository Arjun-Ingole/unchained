import { Download, Plus, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  cx,
  Empty,
  IconButton,
  PageHeader,
  Problem,
  SearchBox,
  SkeletonRows,
  useSelection,
} from "../../components/index.ts";
import { ApiError } from "../../lib/api.ts";
import { type Command, useCommands } from "../../lib/commands.ts";
import { go, useUrl } from "../../lib/router.ts";
import type { Action, Resource, RecordView as Row } from "../../lib/types.ts";
import { sameQuery, useViews, viewPath } from "../views/use-views.ts";
import { ViewMenu } from "../views/view-menu.tsx";
import { BulkBar, BulkDialog } from "./bulk.tsx";
import { recordPath } from "./cell.tsx";
import { useColumns } from "./columns.ts";
import { CreateDialog } from "./create-dialog.tsx";
import { ExportDialog } from "./export-dialog.tsx";
import { FilterBar } from "./filter-bar.tsx";
import { Nothing } from "./nothing.tsx";
import { Pager } from "./pager.tsx";
import { prepare } from "./prepare.ts";
import { RecordTable, revealRow } from "./record-table.tsx";
import { RecordView } from "./record-view.tsx";
import { PAGE, useList } from "./use-list.ts";
import { useWide } from "./use-wide.ts";

/** Beside an open record there is room for this many columns after the title. */
const BESIDE = 3;

type Open = "create" | "export" | { bulk: Action; records: Row[] } | null;

interface Props {
  resource: Resource;
  id?: string | undefined;
}

/** A list without anything in its address opens with the view this person chose for that. */
export function ResourcePage(props: Props) {
  const views = useViews();
  const { search } = useUrl();
  const plain = !props.id && !search;
  const first = views.data?.find((v) => v.resource === props.resource.name && v.first);
  const to = plain && first ? viewPath(first) : null;
  useEffect(() => {
    if (to) go(to, true);
  }, [to]);
  if (to || (plain && views.isPending)) {
    return (
      <>
        <PageHeader title={props.resource.label} />
        <SkeletonRows />
      </>
    );
  }
  return <ResourceList {...props} />;
}

function ResourceList({ resource, id }: Props) {
  const r = useMemo(() => prepare(resource), [resource]);
  const all = useViews();
  const views = all.data?.filter((v) => v.resource === r.name) ?? [];
  const first = views.find((v) => v.first);
  const list = useList(r, { opensWithView: !!first });
  const view = views.find((v) => v.id === list.view);
  const columns = useColumns(r, view);
  const beside = useWide();
  const [dialog, setDialog] = useState<Open>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { rows, offset, page } = list;
  const bulk = r.actions.filter((a) => a.bulk);
  const selection = useSelection(rows.map((x) => x.id));
  // No row stands out until someone uses the keyboard or comes back from a record.
  const [cursor, setCursor] = useState(-1);
  const openedAt = rows.findIndex((x) => x.id === id);
  useEffect(() => {
    if (openedAt >= 0) setCursor(openedAt);
  }, [openedAt]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: opening and closing a record moves rows
  useEffect(() => {
    if (cursor >= 0) revealRow(cursor);
  }, [id, cursor]);

  const records = `${list.selection} ${list.sort} ${list.dir}`;
  const seen = useRef(records);
  useEffect(() => {
    // Other records now, so the old place in the list means nothing.
    if (seen.current !== records) setCursor(-1);
    seen.current = records;
  }, [records]);

  const open = (to: string | null, at = new URLSearchParams(location.search)) => {
    if (!to) at.delete("view");
    go(`${to ? recordPath(r.name, to) : `/r/${r.name}`}${at.size ? `?${at}` : ""}`);
  };
  const close = () => setDialog(null);

  /** Moves on to the page before or after when it reaches the end of this one. */
  const step = async (by: 1 | -1) => {
    if (!rows.length) return;
    const at = id ? openedAt : cursor;
    const next = at < 0 ? 0 : at + by;
    const row = rows[next];
    // A button that was used before would otherwise get the next Enter, not the row.
    if (!id && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (row) {
      setCursor(next);
      if (id) open(row.id);
      return;
    }
    const to = offset + by * PAGE;
    if (page.isPlaceholderData || (by > 0 ? !page.data?.more : offset === 0)) return;
    if (!id) {
      list.setOffset(to);
      return setCursor(by > 0 ? 0 : PAGE - 1);
    }
    const other = await list.rowsAt(to).catch(() => null);
    const target = by > 0 ? other?.rows[0] : other?.rows.at(-1);
    if (!target) return;
    const params = new URLSearchParams(location.search);
    to > 0 ? params.set("offset", String(to)) : params.delete("offset");
    open(target.id, params);
  };
  const select = (range: boolean, by: 0 | 1 | -1 = 0) => {
    const to = Math.max(0, Math.min(rows.length - 1, cursor + by));
    const row = rows[to];
    if (!row) return;
    setCursor(to);
    if (!by) return selection.toggle(row.id, range);
    // Extending starts with the row it starts from, and never takes rows out.
    const from = rows[Math.max(0, cursor)] ?? row;
    selection.set([...new Set([...selection.selected, from.id, row.id])]);
  };
  const here = (label: string, keys: string, run: () => void, more: Partial<Command> = {}) => ({
    ...{ label, keys, run, group: r.label, keyOnly: true },
    ...more,
  });
  const canSelect = bulk.length > 0 && !id;
  useCommands([
    ...(r.create
      ? [here("New record", "c", () => setDialog("create"), { keyOnly: false, icon: Plus })]
      : []),
    ...(r.export
      ? [
          {
            label: `Export ${r.label.toLowerCase()}`,
            group: r.label,
            icon: Download,
            run: () => setDialog("export"),
          },
        ]
      : []),
    ...(r.import
      ? [
          {
            label: `Import ${r.label.toLowerCase()}`,
            group: r.label,
            icon: Upload,
            run: () => go(`/import/${r.name}`),
          },
        ]
      : []),
    here("Search", "/", () => searchRef.current?.focus(), { disabled: !r.searchable }),
    here("Next", "j", () => void step(1)),
    here("Previous", "k", () => void step(-1)),
    here("Down one row", "ArrowDown", () => void step(1), { disabled: !!id }),
    here("Up one row", "ArrowUp", () => void step(-1), { disabled: !!id }),
    here("Open", "Enter", () => rows[cursor] && open(rows[cursor].id), { disabled: !!id }),
    here("Select", "x", () => select(false), { disabled: !canSelect }),
    here("Select up to here", "shift+x", () => select(true), { disabled: !canSelect }),
    here("Select the next one too", "shift+j", () => select(false, 1), { disabled: !canSelect }),
    here("Select the previous one too", "shift+k", () => select(false, -1), {
      disabled: !canSelect,
    }),
    here("Close, or clear the selection", "Escape", () => {
      if (selection.selected.size && !id) selection.clear();
      else if (id) open(null);
      else setCursor(-1);
    }),
  ]);

  const total = list.total && `${list.total.count.toLocaleString()}${list.total.more ? "+" : ""}`;
  const alone = !!id && (!beside || list.full);
  const search = {
    label: `Search ${r.label.toLowerCase()}`,
    value: list.search,
    onSearch: list.setSearch,
    onLeave: () => rows.length && setCursor(0),
  };
  const shown = new URLSearchParams(list.query);
  shown.delete("offset");
  const content = { query: shown.toString(), columns: columns.chosen };
  const chosen = rows.filter((x) => selection.selected.has(x.id));
  return (
    <div className="flex min-h-0 flex-1">
      <section
        aria-label={r.label}
        className={cx("min-w-0 flex-1 flex-col", alone ? "hidden" : "flex")}
      >
        <PageHeader
          title={r.label}
          actions={
            <>
              {r.searchable && (
                <SearchBox {...search} inputRef={searchRef} className="!w-56 max-sm:!hidden" />
              )}
              {r.import && (
                <IconButton label="Import" icon={Upload} onClick={() => go(`/import/${r.name}`)} />
              )}
              {r.export && (
                <IconButton label="Export" icon={Download} onClick={() => setDialog("export")} />
              )}
              {r.create && (
                <Button tone="primary" icon={Plus} onClick={() => setDialog("create")}>
                  New
                </Button>
              )}
            </>
          }
        >
          {total && <span className="tabular-nums text-ink-3">{total}</span>}
        </PageHeader>
        {/* Phones have no room for it next to the title. */}
        {r.searchable && (
          <div className="border-b border-line px-4 py-2 sm:hidden">
            <SearchBox {...search} className="" />
          </div>
        )}
        <FilterBar
          resource={r}
          list={list}
          columns={columns}
          views={
            <ViewMenu
              resource={r}
              views={views}
              view={view}
              content={content}
              changed={
                view
                  ? !sameQuery(content.query, view.query) || columns.changed
                  : content.query !== "" || columns.changed
              }
            />
          }
        />
        {page.error instanceof ApiError && page.error.status === 422 && list.filtered ? (
          <Empty
            title="This filter can't be used"
            action={<Button onClick={list.clear}>Clear search and filters</Button>}
          >
            {page.error.message}
          </Empty>
        ) : page.error ? (
          <Problem error={page.error} retry={() => page.refetch()} />
        ) : page.isPending ? (
          <SkeletonRows />
        ) : !rows.length ? (
          <Nothing resource={r} list={list} onCreate={() => setDialog("create")} />
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <RecordTable
              resource={r}
              list={list}
              columns={id ? columns.shown.slice(0, BESIDE) : columns.shown}
              selection={bulk.length ? selection : null}
              cursor={cursor}
              openId={id}
              onOpen={(row) => open(row.id)}
            />
            {bulk.length > 0 && chosen.length > 0 && (
              <BulkBar
                actions={bulk}
                selected={chosen.length}
                onRun={(a) => setDialog({ bulk: a, records: chosen })}
                onClear={selection.clear}
              />
            )}
          </div>
        )}
        <Pager list={list} total={total} />
      </section>
      {id && (
        <RecordView
          key={id}
          resource={r}
          id={id}
          row={rows[openedAt]}
          mode={alone ? "page" : "panel"}
          position={openedAt < 0 ? undefined : `${offset + openedAt + 1} of ${total ?? "…"}`}
          backTo={`/r/${r.name}${list.address ? `?${list.address}` : ""}`}
          onStep={(by) => void step(by)}
          onClose={() => open(null)}
          onResize={beside ? () => list.setFull(!list.full) : undefined}
        />
      )}
      {dialog === "create" && r.create && (
        <CreateDialog resource={r} create={r.create} onClose={close} />
      )}
      {dialog === "export" && r.export && (
        <ExportDialog resource={r} mfa={r.export.mfa} list={list} onClose={close} />
      )}
      {dialog && typeof dialog === "object" && (
        <BulkDialog
          resource={r}
          action={dialog.bulk}
          records={dialog.records}
          onSelect={selection.set}
          onClose={close}
        />
      )}
    </div>
  );
}
