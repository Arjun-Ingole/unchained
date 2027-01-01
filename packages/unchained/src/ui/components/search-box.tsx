import { Search, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";
import { Kbd } from "./kbd.tsx";

/** Searches a moment after typing stops. Enter or the down arrow moves on to the results. */
export function SearchBox({
  label,
  value,
  onSearch,
  onLeave,
  inputRef,
  className,
}: {
  label: string;
  /** What the address says, which can also change by going back. */
  value: string;
  onSearch: (term: string) => void;
  /** Called when the person moves on to the results. */
  onLeave?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  const [term, setTerm] = useState(value);
  const sent = useRef(value);
  const search = useRef(onSearch);
  search.current = onSearch;
  useEffect(() => {
    // Not our own change coming back, which would undo what was typed meanwhile.
    if (value !== sent.current) setTerm(value);
    sent.current = value;
  }, [value]);
  useEffect(() => {
    if (term.trim() === sent.current) return;
    const t = setTimeout(() => {
      sent.current = term.trim();
      search.current(sent.current);
    }, 150);
    return () => clearTimeout(t);
  }, [term]);
  return (
    <div className={cx("field !flex items-center gap-2 !py-0 !pr-1.5", className)}>
      <Icon of={Search} className="size-3.5 text-ink-3" />
      <input
        ref={input}
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
          else if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault();
            e.currentTarget.blur();
            onLeave?.();
          }
        }}
        placeholder="Search"
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent outline-none"
      />
      {term ? (
        <button
          type="button"
          aria-label="Clear the search"
          onClick={() => {
            setTerm("");
            input.current?.focus();
          }}
          className="grid size-5 shrink-0 place-items-center rounded text-ink-3 hover:bg-active hover:text-ink"
        >
          <Icon of={X} className="size-3.5" />
        </button>
      ) : (
        <Kbd keys="/" />
      )}
    </div>
  );
}
