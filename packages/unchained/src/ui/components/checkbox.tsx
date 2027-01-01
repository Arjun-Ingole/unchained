import type { ChangeEvent, ReactNode } from "react";
import { cx } from "./cx.ts";

interface Props {
  checked: boolean;
  onChange: (checked: boolean, e: ChangeEvent<HTMLInputElement>) => void;
  /** Visible text. In a table, leave it out and use aria-label. */
  label?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}

const Row = ({
  label,
  hint,
  disabled,
  className,
  children,
}: Partial<Props> & { children: ReactNode }) => (
  // biome-ignore lint/a11y/noLabelWithoutControl: the input is one of the children
  <label className={cx("flex items-start gap-2.5", disabled && "opacity-50", className)}>
    {children}
    {label && (
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint && <span className="block text-small text-ink-3">{hint}</span>}
      </span>
    )}
  </label>
);

/** Native inputs, so forms, keyboards and screen readers work without any help from us. */
export function Checkbox({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  className,
  indeterminate = false,
  ...aria
}: Props & {
  /** Some, but not all, of what this box stands for is selected. */
  indeterminate?: boolean;
}) {
  const on = checked || indeterminate;
  const box = (
    <span className={cx("relative grid size-4 shrink-0 place-items-center", !!label && "my-0.5")}>
      <input
        type="checkbox"
        {...aria}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate;
        }}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked, e)}
        className={cx(
          // The hit area is larger than the box.
          "absolute size-3.5 appearance-none rounded-[4px] border transition-colors before:absolute before:-inset-2",
          on
            ? "border-accent-solid bg-accent-solid"
            : "border-line-control bg-field enabled:hover:border-ink-2",
        )}
      />
      {on && (
        <svg
          viewBox="0 0 14 14"
          className="pointer-events-none relative size-3.5 fill-none stroke-on-solid stroke-[1.75]"
          aria-hidden="true"
        >
          <path
            d={indeterminate ? "M4 7h6" : "m3.8 7.3 2.2 2.2 4.2-4.8"}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
  return label ? <Row {...{ label, hint, disabled, className }}>{box}</Row> : box;
}

/** For settings that take effect at once. In a form with a submit button, use Checkbox. */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  className,
  ...aria
}: Props) {
  const track = (
    <span className={cx("relative inline-flex h-4 w-7 shrink-0", !!label && "my-0.5")}>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        {...aria}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked, e)}
        className="peer absolute inset-0 appearance-none rounded-full bg-line-control transition-colors before:absolute before:-inset-2 checked:bg-accent-solid"
      />
      <span className="pointer-events-none absolute left-0.5 top-0.5 size-3 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-3" />
    </span>
  );
  return label ? <Row {...{ label, hint, disabled, className }}>{track}</Row> : track;
}
