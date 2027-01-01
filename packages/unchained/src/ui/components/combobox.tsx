import { Combobox as Base } from "@base-ui/react/combobox";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "./cx.ts";
import { type FieldProps, useControl, withField } from "./field.tsx";
import { Icon, Spinner } from "./icon.tsx";

export interface Choice {
  value: string;
  label: string;
  /** A second line that tells similar choices apart, such as an email. */
  detail?: string | undefined;
}
interface Props extends FieldProps {
  /** The whole choice, not only its id, so its label shows before anything has loaded. */
  value: Choice | null;
  onChange: (value: Choice | null) => void;
  /** Everything there is to choose from. Or use "load" to search on the server. */
  options?: Choice[];
  /** Called with "" when opened, then as the person types. Stop when the signal aborts. */
  load?: (search: string, signal: AbortSignal) => Promise<Choice[]>;
  placeholder?: string;
  autoFocus?: boolean;
}

/** Runs "load" while the list is open, a moment after typing stops. Older answers are dropped. */
function useLoaded(load: Props["load"], search: string, open: boolean) {
  const [state, setState] = useState<{ found: Choice[]; busy: boolean; error?: string }>({
    found: [],
    busy: false,
  });
  const latest = useRef(load);
  latest.current = load;
  const remote = !!load;
  useEffect(() => {
    if (!open || !remote) return;
    const stop = new AbortController();
    setState((s) => ({ found: s.found, busy: true }));
    const wait = setTimeout(
      async () => {
        try {
          const found = (await latest.current?.(search, stop.signal)) ?? [];
          if (!stop.signal.aborted) setState({ found, busy: false });
        } catch (e) {
          if (stop.signal.aborted) return;
          const error = e instanceof Error ? e.message : "Couldn't load the list.";
          setState({ found: [], busy: false, error });
        }
      },
      search ? 150 : 0,
    );
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [search, open, remote]);
  return state;
}

function Control(props: Props) {
  const { value, options, load } = props;
  const control = useControl(props);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value?.label ?? "");
  // Opening the list shows everything, not only what matches the current choice.
  const search = text === (value?.label ?? "") ? "" : text.trim();
  const { found, busy, error } = useLoaded(load, search, open);
  // Follow changes made outside, such as a form being reset.
  useEffect(() => setText(value?.label ?? ""), [value]);

  const items = useMemo(() => {
    if (load) return found;
    const wanted = search.toLowerCase();
    return (options ?? []).filter((o) =>
      `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(wanted),
    );
  }, [load, found, options, search]);

  const status = error ?? (busy && !items.length ? "Loading" : items.length ? "" : "No matches");
  return (
    <Base.Root
      items={items}
      filter={null}
      value={value}
      inputValue={text}
      open={open}
      autoHighlight
      disabled={props.disabled ?? false}
      required={props.required ?? false}
      isItemEqualToValue={(a: Choice, b: Choice) => a.value === b.value}
      itemToStringLabel={(c: Choice) => c.label}
      onValueChange={(v) => props.onChange(v as Choice | null)}
      onInputValueChange={setText}
      onOpenChange={(next) => {
        setOpen(next);
        // Half-typed text isn't a choice. Show what is really selected.
        if (!next) setText(value?.label ?? "");
      }}
    >
      <Base.InputGroup
        className={cx("field flex items-center gap-1 !py-0 !pr-1", !props.label && props.className)}
      >
        <Base.Input
          {...control}
          autoFocus={props.autoFocus ?? false}
          placeholder={props.placeholder ?? "Search"}
          className="h-[calc(var(--control)-2px)] min-w-0 flex-1 bg-transparent outline-none"
        />
        {busy && <Spinner className="animate-late size-3.5 text-ink-3" />}
        {value && !props.required && (
          <Base.Clear
            aria-label="Clear"
            className="grid size-5 place-items-center rounded text-ink-3 hover:bg-active hover:text-ink"
          >
            <Icon of={X} className="size-3.5" />
          </Base.Clear>
        )}
        <Base.Trigger
          aria-label="Show the list"
          className="grid size-5 place-items-center rounded text-ink-3 hover:text-ink"
        >
          <Icon of={ChevronsUpDown} className="size-3.5" />
        </Base.Trigger>
      </Base.InputGroup>
      <Base.Portal>
        <Base.Positioner align="start" sideOffset={4} collisionPadding={8} className="z-50">
          <Base.Popup className="popup w-(--anchor-width) min-w-56" aria-busy={busy || undefined}>
            <Base.Status
              className={cx("empty:hidden px-3 py-2.5", error ? "text-bad" : "text-ink-3")}
            >
              {status}
            </Base.Status>
            <Base.List className="max-h-[min(320px,var(--available-height))] scroll-py-1 overflow-y-auto overscroll-contain p-1 outline-none data-empty:p-0">
              {(c: Choice) => (
                <Base.Item key={c.value} value={c} className="popup-item">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.label}</span>
                    {c.detail && (
                      <span className="block truncate text-small text-ink-3">{c.detail}</span>
                    )}
                  </span>
                  <Base.ItemIndicator>
                    <Icon of={Check} className="size-3.5 text-ink-2" />
                  </Base.ItemIndicator>
                </Base.Item>
              )}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

/** Pick one of many by typing, such as a linked record. */
export const Combobox = (props: Props) => withField(props, <Control {...props} />);
