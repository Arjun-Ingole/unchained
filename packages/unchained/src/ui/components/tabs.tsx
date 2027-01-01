import { type KeyboardEvent, type ReactNode, useId } from "react";
import { cx } from "./cx.ts";

interface Option<T extends string> {
  value: T;
  label: string;
  count?: number | undefined;
}
interface Props<T extends string> {
  /** What the choice is about, for screen readers. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Option<T>[];
  className?: string;
}

const Count = ({ n }: { n: number | undefined }) =>
  n === undefined ? null : <span className="tabular-nums text-ink-2">{n}</span>;

/** Switches between views of the same thing. Arrow keys move, and the panel follows at once. */
export function Tabs<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
  children,
}: Props<T> & { children: ReactNode }) {
  const id = useId();
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = options.findIndex((o) => o.value === value);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: options.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = options[(to + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    document.getElementById(`${id}-${next.value}`)?.focus();
  };
  return (
    <>
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={move}
        className={cx("flex shrink-0 gap-4 overflow-x-auto border-b border-line", className)}
      >
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              id={`${id}-${o.value}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`${id}-panel`}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(o.value)}
              className={cx(
                "relative flex h-9 items-center gap-1.5 whitespace-nowrap rounded-sm font-medium focus-visible:-outline-offset-2",
                on
                  ? "text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-ink"
                  : "text-ink-3 hover:text-ink",
              )}
            >
              {o.label}
              <Count n={o.count} />
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${value}`}
        className="min-h-0 flex-1"
      >
        {children}
      </div>
    </>
  );
}

/** One of a few settings, all visible. Radio buttons underneath, so arrow keys work. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: Props<T>) {
  const name = useId();
  return (
    <fieldset
      aria-label={label}
      className={cx(
        "inline-flex h-control min-w-0 max-w-full gap-0.5 overflow-x-auto rounded-md bg-active p-0.5 [scrollbar-width:none]",
        className,
      )}
    >
      {options.map((o) => (
        <label
          key={o.value}
          className="flex items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2 font-medium text-ink-2 transition-colors hover:text-ink has-checked:bg-thumb has-checked:text-ink has-checked:shadow-[0_1px_2px_rgb(0_0_0/0.12)] has-focus-visible:outline-2 has-focus-visible:outline-focus"
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={o.value === value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
          <Count n={o.count} />
        </label>
      ))}
    </fieldset>
  );
}
