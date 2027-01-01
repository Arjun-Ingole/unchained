import { Popover as Base } from "@base-ui/react/popover";
import type { ReactElement, ReactNode } from "react";

/** A small panel for content with its own controls, such as a filter. For actions, use Menu. */
export const Popover = ({
  title,
  trigger,
  children,
  align = "start",
  side = "bottom",
  open,
  onOpenChange,
}: {
  /** Its name for screen readers. Show a visible heading inside if people need one. */
  title: string;
  trigger: ReactElement;
  children: ReactNode;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
  /** Only needed to close it from inside, e.g. after choosing something. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) => (
  <Base.Root
    {...(open === undefined ? {} : { open })}
    onOpenChange={(next) => onOpenChange?.(next)}
  >
    <Base.Trigger render={trigger} />
    <Base.Portal>
      <Base.Positioner
        align={align}
        side={side}
        sideOffset={5}
        collisionPadding={6}
        className="z-40"
      >
        <Base.Popup
          aria-label={title}
          className="popup max-h-(--available-height) max-w-[calc(100vw-16px)] overflow-auto overscroll-contain"
        >
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  </Base.Root>
);
