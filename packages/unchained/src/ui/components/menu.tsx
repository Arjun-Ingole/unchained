import { Menu as Base } from "@base-ui/react/menu";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";
import { Kbd } from "./kbd.tsx";
import { Link } from "./link.tsx";

type Align = "start" | "center" | "end";

const popup =
  "popup min-w-44 max-w-80 max-h-(--available-height) overflow-y-auto overscroll-contain p-1";

/** A list of actions opened by a button. Type to jump to an item; arrow keys move. */
export const Menu = ({
  trigger,
  children,
  align = "start",
  side = "bottom",
}: {
  /** The button that opens it, usually a Button or IconButton. */
  trigger: ReactElement;
  children: ReactNode;
  align?: Align;
  side?: "top" | "bottom";
}) => (
  <Base.Root modal={false}>
    <Base.Trigger render={trigger} />
    <Base.Portal>
      <Base.Positioner
        align={align}
        side={side}
        sideOffset={5}
        collisionPadding={6}
        className="z-40"
      >
        <Base.Popup className={popup}>{children}</Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  </Base.Root>
);

interface ItemProps {
  children: ReactNode;
  icon?: LucideIcon | undefined;
  keys?: string | undefined;
  danger?: boolean;
  disabled?: boolean;
}
const body = ({ children, icon, keys, danger }: ItemProps) => (
  <>
    {icon && <Icon of={icon} className={cx("size-4", danger ? "text-bad" : "text-ink-3")} />}
    <span className="min-w-0 flex-1 truncate">{children}</span>
    {keys && <Kbd keys={keys} />}
  </>
);

/** Give it "onSelect" to act, or "to" to go to a page. */
export const MenuItem = (props: ItemProps & ({ onSelect: () => void } | { to: string })) => {
  const className = cx("popup-item", props.danger && "text-bad");
  return "to" in props ? (
    <Base.LinkItem render={<Link to={props.to} />} closeOnClick className={className}>
      {body(props)}
    </Base.LinkItem>
  ) : (
    <Base.Item className={className} disabled={props.disabled ?? false} onClick={props.onSelect}>
      {body(props)}
    </Base.Item>
  );
};

export const MenuSeparator = () => <Base.Separator className="-mx-1 my-1 h-px bg-line" />;

export const MenuGroup = ({ label, children }: { label: string; children: ReactNode }) => (
  <Base.Group>
    <Base.GroupLabel className="px-2 pb-1 pt-1.5 text-small text-ink-3">{label}</Base.GroupLabel>
    {children}
  </Base.Group>
);

/** Pick exactly one. */
export const MenuChoice = <T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: LucideIcon }[];
}) => (
  <Base.RadioGroup value={value} onValueChange={(v) => onChange(v as T)} aria-label={label}>
    {options.map((o) => (
      <Base.RadioItem key={o.value} value={o.value} closeOnClick={false} className="popup-item">
        {body({ children: o.label, icon: o.icon })}
        <Base.RadioItemIndicator>
          <Icon of={Check} className="size-3.5 text-ink-2" />
        </Base.RadioItemIndicator>
      </Base.RadioItem>
    ))}
  </Base.RadioGroup>
);

/** Turns one thing on or off without closing the menu, e.g. a table column. */
export const MenuToggle = ({
  checked,
  onChange,
  children,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) => (
  <Base.CheckboxItem
    checked={checked}
    onCheckedChange={onChange}
    disabled={disabled}
    className="popup-item"
  >
    <span className="grid size-4 place-items-center">
      <Base.CheckboxItemIndicator>
        <Icon of={Check} className="size-3.5" />
      </Base.CheckboxItemIndicator>
    </span>
    <span className="min-w-0 flex-1 truncate">{children}</span>
  </Base.CheckboxItem>
);

export const Submenu = ({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: LucideIcon;
  children: ReactNode;
}) => (
  <Base.SubmenuRoot>
    <Base.SubmenuTrigger className="popup-item">
      {body({ children: label, icon })}
      <Icon of={ChevronRight} className="-mr-1 size-3.5 text-ink-3" />
    </Base.SubmenuTrigger>
    <Base.Portal>
      <Base.Positioner sideOffset={4} alignOffset={-4} collisionPadding={6} className="z-40">
        <Base.Popup className={popup}>{children}</Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  </Base.SubmenuRoot>
);
