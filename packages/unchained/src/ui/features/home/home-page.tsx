import { ArrowRight, Inbox, Search } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Icon, Link, PageBody, PageHeader, Spinner } from "../../components/index.ts";
import { useCommands } from "../../lib/commands.ts";
import { count } from "../../lib/format.ts";
import type { Me } from "../../lib/types.ts";
import { useRequests } from "../requests/use-requests.ts";
import { Outcome } from "../search/outcome.tsx";
import {
  comboboxProps,
  ResultList,
  recordResults,
  resultKeys,
  showOption,
} from "../search/result-list.tsx";
import { useSearch } from "../search/use-search.ts";
import { viewPath } from "../views/address.ts";
import { useViews } from "../views/use-views.ts";

/** Where to start: one box that finds any record, and the way to everything else. */
export function HomePage({ me }: { me: Me }) {
  const waiting = useRequests().data?.filter((r) => r.canDecide).length ?? 0;
  const groups = Map.groupBy(me.resources, (r) => r.group ?? "");
  return (
    <>
      <PageHeader title="Home" />
      <PageBody>
        <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-12">
          <RecordSearch me={me} />
          {waiting > 0 && (
            <Link
              to="/requests"
              className="mt-4 flex min-h-row items-center gap-2.5 rounded-lg bg-accent-soft px-3 hover:underline"
            >
              <Icon of={Inbox} className="size-4 text-accent" />
              <span className="flex-1">
                {count(waiting, "request")} {waiting === 1 ? "is" : "are"} waiting for you
              </span>
              <Icon of={ArrowRight} className="size-3.5 text-ink-3" />
            </Link>
          )}
          <div className="mt-8 space-y-7">
            {[...groups].map(([group, resources]) => (
              <section key={group} aria-label={group || "Data"}>
                {(group || groups.size > 1) && (
                  <h2 className="mb-1 text-ink-3">{group || "Other"}</h2>
                )}
                <ul className="-mx-2">
                  {resources.map((r) => (
                    <ResourceLine key={r.name} resource={r} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </PageBody>
    </>
  );
}

function ResourceLine({ resource: r }: { resource: Me["resources"][number] }) {
  const views = useViews().data?.filter((v) => v.resource === r.name) ?? [];
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 rounded-md px-2 py-1.5 hover:bg-hover">
      <Link to={`/r/${r.name}`} className="rounded-sm font-medium hover:underline">
        {r.label}
      </Link>
      <span className="min-w-0 flex-1 truncate text-ink-3">{r.description}</span>
      {views.length > 0 && (
        <span className="flex min-w-0 flex-wrap gap-x-3">
          {views.slice(0, 3).map((v) => (
            <Link
              key={v.id}
              to={viewPath(v)}
              className="truncate rounded-sm text-ink-2 hover:text-ink hover:underline"
            >
              {v.name}
            </Link>
          ))}
        </span>
      )}
    </li>
  );
}

function RecordSearch({ me }: { me: Me }) {
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const search = useSearch(typed, () => {});
  const { exact, rest } = recordResults(me, search);
  const results = [...exact, ...rest];
  const here = Math.min(at, results.length - 1);
  const current = results[here];
  useCommands([
    {
      label: "Search records",
      group: "Home",
      keys: "/",
      keyOnly: true,
      run: () => input.current?.focus(),
    },
  ]);
  return (
    <div>
      <div className="field !flex !min-h-10 items-center gap-2.5 !px-3">
        <Icon of={Search} className="size-4 text-ink-3" />
        <input
          ref={input}
          // Not by touch, where it would open the keyboard. Without any pointer it matters most.
          // biome-ignore lint/a11y/noAutofocus: looking something up is what this page is for
          autoFocus={!matchMedia("(pointer: coarse)").matches}
          {...comboboxProps(id, here, results.length)}
          aria-label="Find a record"
          placeholder="Paste or type an email, a name or a number"
          value={typed}
          onChange={(e) => {
            search.typed();
            setTyped(e.target.value);
            setAt(0);
          }}
          onPaste={(e) => {
            const { value, selectionStart, selectionEnd } = e.currentTarget;
            const whole = selectionStart === 0 && selectionEnd === value.length;
            if (search.pasted(e.clipboardData.getData("text"), whole)) e.preventDefault();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (typed) setTyped("");
              else e.currentTarget.blur();
            } else if (e.key === "Enter" && search.busy) search.openWhenReady();
            else {
              resultKeys(e, here, results.length, {
                move: (to) => {
                  setAt(to);
                  showOption(id, to);
                },
                pick: () => current?.run(),
              });
            }
          }}
          className="h-9 min-w-0 flex-1 bg-transparent text-title outline-none pointer-coarse:text-[16px]"
        />
        {search.busy && <Spinner className="animate-late size-4 text-ink-3" />}
      </div>
      {results.length > 0 && (
        <ResultList
          id={id}
          results={results}
          at={here}
          onPoint={setAt}
          onPick={(r) => r.run()}
          className="mt-2 rounded-lg p-1.5 shadow-[0_0_0_1px_var(--line)]"
        />
      )}
      <Outcome search={search} none={!results.length} />
    </div>
  );
}
