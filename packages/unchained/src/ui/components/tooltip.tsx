import { Tooltip as Base } from "@base-ui/react/tooltip";
import type { ReactElement } from "react";
import { Kbd } from "./kbd.tsx";

export type Side = "top" | "bottom" | "left" | "right";

/**
 * Names a control on hover and keyboard focus. It is extra help only: touch screens don't show it,
 * so the control needs its own label too.
 */
export const Tooltip = ({
  label,
  keys,
  side = "bottom",
  children,
}: {
  label: string;
  keys?: string | undefined;
  side?: Side;
  children: ReactElement;
}) => (
  <Base.Root>
    <Base.Trigger render={children} />
    <Base.Portal>
      <Base.Positioner side={side} sideOffset={6} collisionPadding={8} className="z-50">
        <Base.Popup className="popup flex max-w-64 items-center gap-2 !rounded-md !bg-tip px-2 py-1 text-small text-tip-ink !shadow-md">
          {label}
          {keys && <Kbd keys={keys} tone="tip" />}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  </Base.Root>
);

/** Once one tooltip is open, its neighbours open at once. */
export const TooltipProvider = Base.Provider;
