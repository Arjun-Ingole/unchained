import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CornerDownLeft, FileText, type LucideIcon, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { cx, DialogFrame, HiddenTitle, Icon, Kbd, Spinner } from "../components/index.ts";
import { titleOf } from "../features/records/cell.tsx";
import { api } from "../lib/api.ts";
import { useAllCommands, useCommands } from "../lib/commands.ts";
import { go } from "../lib/router.ts";
import type { Me, RecordView } from "../lib/types.ts";
import type { Page, Place } from "./pages.tsx";

interface Result {
  id: string;
  group: string;
  label: string;
  icon: LucideIcon;
  keys?: string | undefined;
  run: () => void;
}
const EACH = 5;

/** Every word must appear. Names that start with the search come first, and groups stay whole. */
function matching(results: Result[], term: string): Result[] {
  const wanted = term.toLowerCase().split(/\s+/).filter(Boolean);
  const starts = (r: Result) => (r.label.toLowerCase().startsWith(term.toLowerCase()) ? 0 : 1);
  const found = results.filter((r) =>
    wanted.every((w) => `${r.label} ${r.group}`.toLowerCase().includes(w)),
  );
  if (!term) return found;
  const sorted = found.toSorted((a, b) => starts(a) - starts(b));
  return [...Map.groupBy(sorted, (r) => r.group).values()].flat();
}

/** Records whose search columns match, from every resource at once. */
function useRecords(me: Me, search: string) {
  const query = useQuery({
    queryKey: ["palette", search],
    enabled: search.length > 1,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const from = me.resources.filter((r) => r.searchable);
      const answers = await Promise.allSettled(
        from.map((r) =>
          api<{ rows: RecordView[] }>(`r/${r.name}?search=${encodeURIComponent(search)}`),
        ),
      );
      signal.throwIfAborted();
      // One slow or broken database shouldn't hide what the others found.
      return answers.flatMap((a, i): Result[] => {
        const r = from[i];
        if (a.status === "rejected" || !r) return [];
        return a.value.rows.slice(0, EACH).map((row) => {
          const to = `/r/${r.name}/${encodeURIComponent(row.id)}`;
          const label = titleOf(r, row);
          return { id: to, group: r.label, label, icon: FileText, run: () => go(to) };
        });
      });
    },
  });
  return { records: search.length > 1 ? (query.data ?? []) : [], busy: query.isFetching };
}

interface Props {
  me: Me;
  pages: Page[];
  sections: { label: string; places: Place[] }[];
  onClose: () => void;
}

function Body({ me, pages, sections, onClose }: Props) {
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const commands = useAllCommands();
  const { records, busy } = useRecords(me, search);
  useCommands([{ label: "Close search", keys: "mod+k", run: onClose }]);
  useEffect(() => {
    const t = setTimeout(() => setSearch(term.trim()), 120);
    return () => clearTimeout(t);
  }, [term]);

  const fixed: Result[] = [
    ...commands
      .filter((c) => !c.keyOnly && c.group !== "Everywhere" && c.group !== "Preferences")
      .map((c) => ({ ...c, group: c.group ?? "This page" })),
    ...pages
      .filter((p) => p.place !== "hidden")
      .map((p) => ({
        group: "Pages",
        label: p.label,
        icon: p.icon,
        keys: p.keys,
        run: () => go(`/${p.path}`),
      })),
    ...sections.flatMap((s) =>
      s.places.map((p) => ({
        group: s.label,
        label: p.label,
        icon: p.icon,
        run: () => go(p.to),
      })),
    ),
    ...commands
      .filter((c) => !c.keyOnly && (c.group === "Everywhere" || c.group === "Preferences"))
      .map((c) => ({ ...c, group: "Preferences" })),
  ].map((r) => ({ icon: CornerDownLeft, ...r, id: `${r.group}/${r.label}` }));
  const results = [...matching(fixed, term.trim()), ...(term.trim() ? records : [])];
  const current = results[Math.min(at, results.length - 1)];

  const move = (to: number) => {
    const next = (to + results.length) % results.length;
    setAt(next);
    // The heading above the first result should come into view with it.
    if (next === 0) list.current?.scrollTo({ top: 0 });
    else document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const pick = (r: Result) => {
    onClose();
    // Wait until the palette is gone, so a dialog opened by the command gets the focus.
    setTimeout(r.run);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !results.length) return;
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Enter" && current) pick(current);
    else return;
    e.preventDefault();
  };
  return (
    <>
      <HiddenTitle>Search</HiddenTitle>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-4">
        <Icon of={Search} className="size-4 text-ink-3" />
        <input
          role="combobox"
          aria-label="Search pages, records and actions"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={current ? `${id}-${results.indexOf(current)}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setAt(0);
            list.current?.scrollTo({ top: 0 });
          }}
          onKeyDown={keys}
          placeholder="Find a page, record or action"
          className="h-12 min-w-0 flex-1 bg-transparent text-title outline-none pointer-coarse:text-[16px]"
        />
        {busy && <Spinner className="animate-late size-4 text-ink-3" />}
      </div>
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label="Results"
        className="min-h-0 flex-1 scroll-py-1.5 overflow-y-auto overscroll-contain p-1.5"
      >
        {results.map((r, i) => (
          <div key={r.id}>
            {results[i - 1]?.group !== r.group && (
              <p className="px-2.5 pb-1 pt-2 text-small text-ink-3">{r.group}</p>
            )}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: the input above handles the keys */}
            {/* biome-ignore lint/a11y/useFocusableInteractive: focus stays in the input */}
            <div
              id={`${id}-${i}`}
              role="option"
              aria-selected={r === current}
              onMouseMove={() => setAt(i)}
              onClick={() => pick(r)}
              className={cx(
                "flex h-[calc(var(--control)+6px)] items-center gap-2.5 rounded-md px-2.5",
                r === current && "bg-active",
              )}
            >
              <Icon of={r.icon} className="size-4 text-ink-3" />
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              {r.keys && <Kbd keys={r.keys} />}
            </div>
          </div>
        ))}
        {!results.length && (
          <p className="py-10 text-center text-ink-3">
            {busy || term.trim() !== search ? "Searching" : "No matches"}
          </p>
        )}
      </div>
      <p role="status" className="sr-only">
        {term && !busy && `${results.length} results`}
      </p>
    </>
  );
}

export const Palette = (props: Props) => (
  <DialogFrame
    onClose={props.onClose}
    place="items-start justify-center px-3 pt-[max(12px,min(13vh,120px))]"
    className="animate-dialog max-h-[min(440px,calc(100dvh-24px))] w-full max-w-[600px] overflow-hidden rounded-xl"
  >
    <Body {...props} />
  </DialogFrame>
);
