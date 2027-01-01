import { Select as Base } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { type FieldProps, useControl, useLabelId, withField } from "./field.tsx";
import { Icon } from "./icon.tsx";

export interface Option<T extends string = string> {
  value: T;
  label: string;
  /** Shown before the label, e.g. a status icon. */
  icon?: ReactNode;
  disabled?: boolean;
}
interface Props<T extends string> extends FieldProps {
  value: T | null;
  options: Option<T>[];
  placeholder?: string;
  autoFocus?: boolean;
}
/** With "clearable", people can go back to no value and onChange may receive null. */
type Change<T extends string> =
  | { clearable?: false; onChange: (value: T) => void }
  | { clearable: true; onChange: (value: T | null) => void };

function Control<T extends string>(props: Props<T> & Change<T>) {
  const control = useControl(props);
  const labelId = useLabelId();
  const chosen = props.options.find((o) => o.value === props.value);
  const options: (Option<T> | { value: null; label: string; icon?: ReactNode })[] = props.clearable
    ? [{ value: null, label: props.placeholder ?? "None" }, ...props.options]
    : props.options;
  return (
    <Base.Root
      items={options}
      value={props.value}
      modal={false}
      disabled={props.disabled ?? false}
      required={props.required ?? false}
      {...(props.name ? { name: props.name } : {})}
      onValueChange={(v) => {
        if (v !== null || props.clearable) (props.onChange as (v: T | null) => void)(v as T | null);
      }}
    >
      <Base.Trigger
        {...control}
        aria-labelledby={labelId ? `${labelId} ${control.id}` : undefined}
        autoFocus={props.autoFocus ?? false}
        className={cx("field flex items-center gap-2 text-left", !props.label && props.className)}
      >
        {chosen?.icon}
        <Base.Value className={cx("min-w-0 flex-1 truncate", !chosen && "text-ink-3")}>
          {chosen?.label ?? props.placeholder ?? "Choose"}
        </Base.Value>
        <Base.Icon>
          <Icon of={ChevronsUpDown} className="-mr-0.5 size-3.5 text-ink-3" />
        </Base.Icon>
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner
          alignItemWithTrigger={false}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50"
        >
          <Base.Popup className="popup min-w-(--anchor-width)">
            <Base.List className="max-h-[min(320px,var(--available-height))] scroll-py-1 overflow-y-auto overscroll-contain p-1 outline-none">
              {options.map((o) => (
                <Base.Item
                  key={o.value ?? ""}
                  value={o.value}
                  disabled={"disabled" in o && !!o.disabled}
                  className={cx("popup-item pr-2", o.value === null && "text-ink-3")}
                >
                  {o.icon}
                  <Base.ItemText className="min-w-0 flex-1 truncate">{o.label}</Base.ItemText>
                  <Base.ItemIndicator>
                    <Icon of={Check} className="size-3.5 text-ink-2" />
                  </Base.ItemIndicator>
                </Base.Item>
              ))}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

/** Pick one of a short, known list. For long or remote lists, use Combobox. */
export const Select = <T extends string>(props: Props<T> & Change<T>) =>
  withField(props, <Control {...props} />);
