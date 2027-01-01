import { ChevronRight, type LucideIcon, Search } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { cx, Icon, Kbd, Link, Skeleton } from "../components/index.ts";
import { VIEW } from "../features/views/use-views.ts";
import { useUrl } from "../lib/router.ts";
import { useSaved } from "../lib/saved.ts";
import type { Me } from "../lib/types.ts";
import { type Group, type Page, type Place, slots } from "./pages.tsx";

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

/** Shown once there is a use for it, and always while someone is on it, so they aren't lost. */
function PageItem({ page, me, here }: { page: Page; me: Me; here: string }) {
  const to = `/${page.path}`;
  const wanted = page.useWanted?.(me) ?? true;
  const count = page.useCount?.() ?? 0;
  if (!wanted && here !== to) return null;
  return <Item to={to} label={page.label} icon={page.icon} here={here} count={count} />;
}

/** The named views of a list. They line up with its name, without icons of their own. */
function Views({ place, here }: { place: Place; here: string }) {
  const { searchParams } = useUrl();
  const open = here === place.to ? searchParams.get(VIEW) : null;
  if (!place.views?.length) return null;
  return (
    <li>
      <ul className="space-y-px">
        {place.views.map((v) => (
          <li key={v.id}>
            <Link
              to={v.to}
              aria-current={v.id === open ? "page" : undefined}
              className={cx(
                "flex h-control items-center rounded-md pl-8 pr-2",
                v.id === open
                  ? "bg-active font-medium text-ink"
                  : "text-ink-3 hover:bg-active/60 hover:text-ink",
              )}
            >
              <span className="truncate">{v.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** A heading that folds its items away. The current page stays visible, so people aren't lost. */
function Section({ group: { key, label, places }, here }: { group: Group; here: string }) {
  const [closed, setClosed] = useSaved(`menu.${key}`, false);
  const { searchParams } = useUrl();
  const shown = closed ? places.filter((i) => i.to === here) : places;
  if (!places.length) return null;
  return (
    <div className="mt-4">
      <button
        type="button"
        aria-expanded={!closed}
        onClick={() => setClosed(!closed)}
        className="group mb-px flex h-control-sm w-full items-center gap-1 rounded-md px-2 text-small text-ink-3 hover:text-ink"
      >
        <span className="truncate">{label}</span>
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
        {shown.map((i) => {
          const inView = i.to === here && i.views?.some((v) => v.id === searchParams.get(VIEW));
          return (
            <Fragment key={i.to}>
              <Item to={i.to} label={i.label} icon={i.icon} here={inView ? "" : here} />
              <Views place={i} here={here} />
            </Fragment>
          );
        })}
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
  sections: Group[];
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
            <PageItem key={p.path} page={p} me={me} here={here} />
          ))}
        </ul>
        {sections.map((s) => (
          <Section key={s.key} group={s} here={here} />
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
