import { Dialog as Base } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";
import { Layer, useLayer } from "../lib/commands.ts";
import { cx } from "./cx.ts";
import { Icon } from "./icon.tsx";

interface Props {
  title: string;
  /** Called on Escape, a click outside and the close button. Render nothing to close it. */
  onClose: () => void;
  children: ReactNode;
  /** One or two sentences under the title. Read out when the dialog opens. */
  description?: ReactNode;
  /** Buttons, kept in view while the content scrolls. Put the main one last. */
  footer?: ReactNode;
  /** What gets focus first. By default the first field or button. */
  initialFocus?: RefObject<HTMLElement | null> | undefined;
}

/** Starts in the first field, or on the window itself, so Escape and reading start at the top. */
const firstField = (popup: HTMLElement | null) =>
  popup?.querySelector<HTMLElement>(
    "input:not([type=hidden], :disabled), textarea:not(:disabled), button[role=combobox]:not(:disabled)",
  ) ?? popup;

/** The window itself, without a header. Put a HiddenTitle inside it. */
export const DialogFrame = ({
  onClose,
  initialFocus,
  place,
  className,
  children,
}: Pick<Props, "onClose" | "initialFocus" | "children"> & { place: string; className: string }) => {
  const layer = useLayer();
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Base.Root open onOpenChange={(open) => !open && onClose()}>
      <Base.Portal>
        <Base.Backdrop forceRender className="animate-scrim fixed inset-0 z-30 bg-scrim" />
        <Base.Viewport className={cx("fixed inset-0 z-30 flex", place)}>
          <Base.Popup
            ref={popup}
            className={cx("flex flex-col bg-raised shadow-dialog !outline-none", className)}
            initialFocus={(how) =>
              initialFocus?.current ??
              // On touch screens, focusing a field would cover half the dialog with a keyboard.
              (how === "touch" ? popup.current : firstField(popup.current))
            }
          >
            <Layer value={layer}>{children}</Layer>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
};

/** Without a tooltip, which would take the first Escape for itself. */
const Close = ({ onClick, className }: { onClick: () => void; className: string }) => (
  <button
    type="button"
    aria-label="Close"
    onClick={onClick}
    className={cx(
      "grid size-control shrink-0 place-items-center rounded-md text-ink-3 hover:bg-active hover:text-ink",
      className,
    )}
  >
    <Icon of={X} />
  </button>
);

/** Names a DialogFrame that has no visible heading. */
export const HiddenTitle = ({ children }: { children: ReactNode }) => (
  <Base.Title className="sr-only">{children}</Base.Title>
);

const Footer = ({ children }: { children: ReactNode }) => (
  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
    {children}
  </div>
);

const WIDTH = { sm: "max-w-[400px]", md: "max-w-[500px]", lg: "max-w-[680px]" };

/** One task or question on top of the page. Mount it to open it, and unmount it to close it. */
export const Dialog = ({
  title,
  onClose,
  children,
  description,
  footer,
  initialFocus,
  size = "md",
}: Props & { size?: keyof typeof WIDTH }) => (
  <DialogFrame
    onClose={onClose}
    initialFocus={initialFocus}
    place="items-start justify-center px-3 pt-[max(12px,min(13vh,120px))]"
    className={cx(
      "animate-dialog max-h-[min(80vh,calc(100dvh-24px))] w-full rounded-xl",
      WIDTH[size],
    )}
  >
    <header className="flex shrink-0 items-start gap-3 px-5 pb-1 pt-4">
      <div className="min-w-0 flex-1">
        <Base.Title className="text-title font-semibold">{title}</Base.Title>
        {description && (
          <Base.Description render={<div />} className="mt-0.5 text-ink-2">
            {description}
          </Base.Description>
        )}
      </div>
      <Close onClick={onClose} className="-mr-1.5 mt-[calc((22px-var(--control))/2)]" />
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-3">
      {children}
    </div>
    {footer && <Footer>{footer}</Footer>}
  </DialogFrame>
);

/** A panel from the edge of the window, for details or longer forms that go with the page. */
export const Sheet = ({
  title,
  onClose,
  children,
  description,
  footer,
  initialFocus,
  side = "right",
  hideHeader = false,
}: Props & {
  side?: "left" | "right";
  /** The title is still read out. */
  hideHeader?: boolean;
}) => (
  <DialogFrame
    onClose={onClose}
    initialFocus={initialFocus}
    place={side === "right" ? "justify-end sm:p-2" : "justify-start"}
    className={cx(
      "h-full overflow-hidden",
      side === "right"
        ? "animate-sheet-right w-full sm:w-[480px] sm:rounded-lg"
        : "animate-sheet-left w-[min(300px,calc(100vw-48px))] !bg-canvas",
    )}
  >
    {hideHeader ? (
      <HiddenTitle>{title}</HiddenTitle>
    ) : (
      <header className="flex min-h-11 shrink-0 items-center gap-3 border-b border-line px-5 py-2">
        <div className="min-w-0 flex-1">
          <Base.Title className="truncate font-medium">{title}</Base.Title>
          {description && (
            <Base.Description render={<div />} className="text-small text-ink-3">
              {description}
            </Base.Description>
          )}
        </div>
        <Close onClick={onClose} className="-mr-2" />
      </header>
    )}
    <div className={cx("min-h-0 flex-1 overflow-y-auto overscroll-contain", !hideHeader && "p-5")}>
      {children}
    </div>
    {footer && <Footer>{footer}</Footer>}
  </DialogFrame>
);
