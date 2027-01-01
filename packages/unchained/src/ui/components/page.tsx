import { createContext, Fragment, type ReactNode, useContext } from "react";
import { cx } from "./cx.ts";
import { Link } from "./link.tsx";

/** The shell puts its menu button here. It shows on phones, and when the menu is hidden. */
export const MenuButton = createContext<ReactNode>(null);

export interface Crumb {
  label: string;
  to?: string;
}

/** Where this page sits. The last part is the page itself. */
export const Breadcrumb = ({ items }: { items: Crumb[] }) => (
  <nav aria-label="Breadcrumb" className="min-w-0">
    <ol className="flex min-w-0 items-center gap-1.5">
      {items.map((c, i) => {
        const last = i === items.length - 1;
        return (
          <Fragment key={c.label}>
            {i > 0 && (
              <li aria-hidden="true" className="text-ink-3">
                ›
              </li>
            )}
            <li className={cx("truncate", last ? "min-w-0" : "shrink-0")}>
              {c.to && !last ? (
                <Link to={c.to} className="rounded-sm text-ink-3 hover:text-ink">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className="font-medium">
                  {c.label}
                </span>
              )}
            </li>
          </Fragment>
        );
      })}
    </ol>
  </nav>
);

/** The top bar. Every page starts with one, because on phones it holds the menu button. */
export const PageHeader = ({
  title,
  parents,
  actions,
  children,
}: {
  title: string;
  /** Pages above this one, shown as a breadcrumb. */
  parents?: Crumb[];
  /** Buttons, on the right. */
  actions?: ReactNode;
  /** Anything else, right after the title, e.g. a count. */
  children?: ReactNode;
}) => (
  <header className="flex h-[calc(var(--control)+17px)] shrink-0 items-center gap-2 border-b border-line px-4">
    {useContext(MenuButton)}
    {parents ? (
      <>
        <h1 className="sr-only">{title}</h1>
        <Breadcrumb items={[...parents, { label: title }]} />
      </>
    ) : (
      <h1 className="truncate font-medium">{title}</h1>
    )}
    {children}
    {actions && <div className="ml-auto flex min-w-0 items-center gap-2">{actions}</div>}
  </header>
);

/** A toolbar under the header, for filters and view options. */
export const Toolbar = ({
  children,
  end,
}: {
  children: ReactNode;
  /** Kept in view on the right. The rest then takes more lines instead of scrolling. */
  end?: ReactNode;
}) =>
  end ? (
    <div className="flex shrink-0 items-start gap-2 border-b border-line py-1.5 pl-4 pr-2">
      <div className="flex min-h-control min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {children}
      </div>
      <div className="flex min-h-control shrink-0 items-center gap-1">{end}</div>
    </div>
  ) : (
    <div className="flex min-h-[calc(var(--control)+13px)] shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-4">
      {children}
    </div>
  );

/** The scrolling part of a page. "text" keeps lines short enough to read. */
export const PageBody = ({
  children,
  width = "full",
}: {
  children: ReactNode;
  width?: "full" | "text";
}) => (
  <div
    // biome-ignore lint/a11y/noNoninteractiveTabindex: lets the keyboard scroll it in Safari
    tabIndex={0}
    className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:-outline-offset-2"
  >
    {width === "text" ? (
      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">{children}</div>
    ) : (
      children
    )}
  </div>
);
