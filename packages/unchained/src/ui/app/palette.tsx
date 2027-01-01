import { CornerDownLeft, Search } from "lucide-react";
import { useId, useRef, useState } from "react";
import { DialogFrame, HiddenTitle, Icon, Spinner } from "../components/index.ts";
import { Outcome } from "../features/search/outcome.tsx";
import {
  comboboxProps,
  type Result,
  ResultList,
  recordResults,
  resultKeys,
  showOption,
} from "../features/search/result-list.tsx";
import { useSearch } from "../features/search/use-search.ts";
import { useAllCommands, useCommands } from "../lib/commands.ts";
import { go } from "../lib/router.ts";
import type { Me } from "../lib/types.ts";
import type { Group, Page } from "./pages.tsx";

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

interface Props {
  me: Me;
  pages: Page[];
  sections: Group[];
  onClose: () => void;
}

function Body({ me, pages, sections, onClose }: Props) {
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const commands = useAllCommands();
  const search = useSearch(typed, onClose);
  const records = recordResults(me, search);
  useCommands([{ label: "Close search", keys: "mod+k", run: onClose }]);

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
      s.places.flatMap((p) => [
        { group: s.label, label: p.label, icon: p.icon, run: () => go(p.to) },
        ...(p.views ?? []).map((v) => ({
          ...{ group: s.label, label: `${p.label}: ${v.label}`, icon: p.icon },
          run: () => go(v.to),
        })),
      ]),
    ),
    ...commands
      .filter((c) => !c.keyOnly && (c.group === "Everywhere" || c.group === "Preferences"))
      .map((c) => ({ ...c, group: "Preferences" })),
  ].map((r) => ({ icon: CornerDownLeft, ...r, id: `${r.group}/${r.label}` }));
  const term = typed.trim();
  // A record that matches in full is almost always what someone in a hurry wants.
  const results = [...records.exact, ...matching(fixed, term), ...records.rest];
  const here = Math.min(at, results.length - 1);
  const current = results[here];

  const pick = (r: Result) => {
    onClose();
    // Wait until the palette is gone, so a dialog opened by the command gets the focus.
    setTimeout(r.run);
  };
  return (
    <>
      <HiddenTitle>Search</HiddenTitle>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-4">
        <Icon of={Search} className="size-4 text-ink-3" />
        <input
          {...comboboxProps(id, here, results.length)}
          aria-label="Search pages, records and actions"
          value={typed}
          onChange={(e) => {
            search.typed();
            setTyped(e.target.value);
            setAt(0);
            list.current?.scrollTo({ top: 0 });
          }}
          onPaste={(e) => {
            const { value, selectionStart, selectionEnd } = e.currentTarget;
            const whole = selectionStart === 0 && selectionEnd === value.length;
            if (search.pasted(e.clipboardData.getData("text"), whole)) e.preventDefault();
          }}
          onKeyDown={(e) => {
            // Nothing else matches yet, so Enter waits for the records.
            if (e.key === "Enter" && search.busy && !matching(fixed, term).length) {
              e.preventDefault();
              return search.openWhenReady();
            }
            resultKeys(e, here, results.length, {
              move: (to) => {
                setAt(to);
                // The heading above the first result should come into view with it.
                if (to === 0) list.current?.scrollTo({ top: 0 });
                else showOption(id, to);
              },
              pick: () => current && pick(current),
            });
          }}
          placeholder="Find a record, page or action"
          className="h-12 min-w-0 flex-1 bg-transparent text-title outline-none pointer-coarse:text-[16px]"
        />
        {search.busy && <Spinner className="animate-late size-4 text-ink-3" />}
      </div>
      <div ref={list} className="min-h-0 flex-1 scroll-py-1.5 overflow-y-auto overscroll-contain">
        <ResultList
          id={id}
          results={results}
          at={here}
          onPoint={setAt}
          onPick={pick}
          className="p-1.5"
        />
        {!results.length && search.busy && (
          <p className="py-10 text-center text-ink-3">Searching</p>
        )}
        <Outcome search={search} none={!results.length} />
      </div>
      <p role="status" className="sr-only">
        {term && !search.busy && `${results.length} results`}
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
