import { ChevronRight, type LucideIcon, Search } from "lucide-react";
import type { ReactNode } from "react";
import { cx, Icon, Kbd, Link, Skeleton } from "../components/index.ts";
import { useSaved } from "../lib/saved.ts";
import type { Me } from "../lib/types.ts";
import { type Page, type Place, slots } from "./pages.tsx";

const Item = ({
  to,
  label,
  icon,
  here,
  count = 0,
}: {
  to: string;
  label: string;
  icon: LucideIcon;
  here: string;
  count?: number;
}) => {
  const on = here === to;
  return (
    <li>
      <Link
        to={to}
        aria-current={on ? "page" : undefined}
        className={cx(
          "flex h-control items-center gap-2 rounded-md px-2",
          on ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-active/60 hover:text-ink",
        )}
      >
        <Icon of={icon} className={cx("size-4", on ? "text-ink-2" : "text-ink-3")} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count > 0 && (
          <span className="text-small font-medium tabular-nums text-ink-2">
            {count}
            <span className="sr-only"> waiting for you</span>
          </span>
        )}
      </Link>
    </li>
  );
};

const PageItem = ({ page, here }: { page: Page; here: string }) => (
  <Item
    to={`/${page.path}`}
    label={page.label}
    icon={page.icon}
    here={here}
    count={page.useCount?.() ?? 0}
  />
);

/** A heading that folds its items away. The current page stays visible, so people aren't lost. */
function Section({ label, items, here }: { label: string; items: Place[]; here: string }) {
  const [closed, setClosed] = useSaved(`menu.${label}`, false);
  const shown = closed ? items.filter((i) => i.to === here) : items;
  if (!items.length) return null;
  return (
    <div className="mt-4">
      <button
        type="button"
        aria-expanded={!closed}
        onClick={() => setClosed(!closed)}
        className="group mb-px flex h-control-sm w-full items-center gap-1 rounded-md px-2 text-small text-ink-3 hover:text-ink"
      >
        {label}
        <Icon
          of={ChevronRight}
          className={cx(
            "size-3 transition-[rotate,opacity]",
            closed
              ? ""
              : "rotate-90 pointer-fine:opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
          )}
        />
      </button>
      <ul className="space-y-px">
        {shown.map((i) => (
          <Item key={i.to} to={i.to} label={i.label} icon={i.icon} here={here} />
        ))}
      </ul>
    </div>
  );
}

const AppName = ({ name }: { name: string }) => (
  <>
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded-[5px] bg-ink text-tiny font-semibold text-canvas"
    >
      {name[0]?.toUpperCase()}
    </span>
    <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
  </>
);

/** Everything in the menu. The shell shows it at the side, or in a drawer on phones. */
export function Nav({
  me,
  pages,
  sections,
  here,
  onSearch,
  person,
}: {
  me: Me;
  pages: Page[];
  sections: { label: string; places: Place[] }[];
  here: string;
  onSearch: () => void;
  person: ReactNode;
}) {
  return (
    <nav aria-label="Main" className="flex h-full flex-col">
      <div className="flex h-[calc(var(--control)+17px)] shrink-0 items-center gap-2 pl-4 pr-2.5">
        <AppName name={me.app} />
        {slots.bell && <slots.bell me={me} />}
      </div>
      <div className="shrink-0 px-2.5 pb-3">
        <button
          type="button"
          onClick={onSearch}
          className="flex h-control w-full items-center gap-2 rounded-md border border-line-strong bg-panel px-2 text-ink-3 transition-colors hover:text-ink-2"
        >
          <Icon of={Search} className="size-3.5" />
          <span className="flex-1 text-left">Search</span>
          <Kbd keys="mod+k" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-4">
        <ul className="space-y-px">
          {pages.map((p) => (
            <PageItem key={p.path} page={p} here={here} />
          ))}
        </ul>
        {sections.map((s) => (
          <Section key={s.label} label={s.label} here={here} items={s.places} />
        ))}
      </div>
      <div className="shrink-0 p-2">{person}</div>
    </nav>
  );
}

export const NavSkeleton = () => (
  <div className="flex h-full flex-col px-4 pt-3.5">
    <Skeleton className="h-4 w-28" />
    <div className="mt-20 space-y-4">
      {["w-20", "w-16", "w-24", "w-14", "w-20"].map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: these never change
        <Skeleton key={i} className={cx("h-3", w)} />
      ))}
    </div>
  </div>
);
