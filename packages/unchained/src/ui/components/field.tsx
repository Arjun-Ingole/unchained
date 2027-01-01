import { CircleAlert } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useId,
} from "react";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";

/** What every form control takes. Without a label, give it an aria-label instead. */
export interface FieldProps {
  label?: string | undefined;
  /** Help that stays visible. Placeholders disappear, so don't put instructions there. */
  hint?: ReactNode;
  /** What is wrong and how to fix it. Replaces the hint. */
  error?: string | undefined;
  required?: boolean | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
  name?: string | undefined;
  "aria-label"?: string | undefined;
  className?: string | undefined;
}

interface FieldState {
  id: string;
  labelId: string;
  describedBy: string | undefined;
}
const FieldContext = createContext<FieldState | null>(null);

/** Label, control, then the hint or error. The controls below use it when you pass a label. */
export function Field({
  label,
  hint,
  error,
  required,
  id: given,
  optional,
  className,
  children,
}: FieldProps & { optional?: boolean; children: ReactNode }) {
  const made = useId();
  const id = given ?? made;
  const note = error ?? hint;
  return (
    <FieldContext
      value={{ id, labelId: `${id}-label`, describedBy: note ? `${id}-note` : undefined }}
    >
      <div className={cx("min-w-0", className)}>
        <label
          id={`${id}-label`}
          htmlFor={id}
          className="mb-1 flex items-baseline gap-1.5 font-medium text-ink-2"
        >
          {label}
          {optional && !required && (
            <span className="text-small font-normal text-ink-3">Optional</span>
          )}
        </label>
        {children}
        {note && (
          <p
            id={`${id}-note`}
            role={error ? "alert" : undefined}
            className={cx("mt-1 flex gap-1.5 text-small", error ? "text-bad" : "text-ink-3")}
          >
            {error && <Icon of={CircleAlert} className="mt-0.5 size-3" />}
            {note}
          </p>
        )}
      </div>
    </FieldContext>
  );
}

/** The attributes that tie a control to its label, hint and error. */
export function useControl(props: FieldProps) {
  const field = useContext(FieldContext);
  return {
    id: field?.id ?? props.id,
    "aria-label": field ? undefined : props["aria-label"],
    "aria-describedby": field?.describedBy,
    "aria-invalid": props.error ? true : undefined,
  };
}
export const useLabelId = () => useContext(FieldContext)?.labelId;

/** Wraps a control in a Field when it has a label, and leaves it alone when it doesn't. */
export const withField = (props: FieldProps, control: ReactNode) =>
  props.label ? (
    <Field {...props} optional={props.required === false}>
      {control}
    </Field>
  ) : (
    control
  );

interface TextProps extends FieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string | undefined;
  autoFocus?: boolean;
  maxLength?: number | undefined;
  minLength?: number | undefined;
}

type InputExtras = Pick<
  ComponentProps<"input">,
  "type" | "inputMode" | "autoComplete" | "spellCheck" | "onBlur" | "onKeyDown" | "min" | "max"
> & { ref?: Ref<HTMLInputElement> };

function Input({
  label,
  hint,
  error,
  onChange,
  className,
  numeric,
  ...props
}: TextProps & InputExtras & { numeric?: boolean }) {
  const control = useControl({ ...props, error });
  return (
    <input
      type="text"
      autoComplete="off"
      {...props}
      {...control}
      onChange={(e) => onChange(e.target.value)}
      className={cx("field", numeric && "tabular-nums", !label && className)}
    />
  );
}

export const TextField = (props: TextProps & InputExtras) => withField(props, <Input {...props} />);

/** Keeps the value as text, so long or precise numbers are never rounded. */
export const NumberField = ({
  onChange,
  decimals = true,
  ...props
}: TextProps & Omit<InputExtras, "type" | "inputMode"> & { decimals?: boolean }) =>
  withField(
    props,
    <Input
      {...props}
      numeric
      inputMode={decimals ? "decimal" : "numeric"}
      onChange={(v) => {
        // Accepts a pasted "1,234.50" but nothing that isn't a number in the making.
        const text = v.replace(/[,\s]/g, "");
        if ((decimals ? /^-?\d*\.?\d*$/ : /^-?\d*$/).test(text)) onChange(text);
      }}
    />,
  );

/** The browser's own date picker, which follows each person's language and calendar. */
export const DateField = (
  props: Omit<TextProps, "placeholder" | "maxLength" | "minLength"> & {
    min?: string;
    max?: string;
    /** Also asks for the time. The value is then "2027-01-04T09:30", without a time zone. */
    withTime?: boolean;
  },
) => {
  const { withTime, ...rest } = props;
  return withField(props, <Input {...rest} numeric type={withTime ? "datetime-local" : "date"} />);
};

/** Grows with its text, up to about ten lines. */
function Area({
  label,
  hint,
  error,
  onChange,
  className,
  rows = 3,
  ...props
}: TextProps & { rows?: number }) {
  const control = useControl({ ...props, error });
  return (
    <textarea
      {...props}
      {...control}
      rows={rows}
      onChange={(e) => onChange(e.target.value)}
      // field-sizing ignores "rows", so the starting height is set here: lines, padding, border.
      style={{ minHeight: rows * 20 + 14 }}
      className={cx("field field-sizing-content max-h-52 resize-none !py-1.5", !label && className)}
    />
  );
}
export const TextareaField = (props: TextProps & { rows?: number }) =>
  withField(props, <Area {...props} />);
