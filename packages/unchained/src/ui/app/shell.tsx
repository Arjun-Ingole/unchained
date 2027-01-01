import { Keyboard, LogOut, Menu as MenuIcon, PanelLeft } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import {
  Button,
  cx,
  Empty,
  IconButton,
  MenuButton,
  PageHeader,
  Sheet,
  Skeleton,
  SkeletonRows,
} from "../components/index.ts";
import { UNREAD_DOT, useUnread } from "../features/notifications/use-notifications.ts";
import { useViews } from "../features/views/use-views.ts";
import { useCommands } from "../lib/commands.ts";
import { go, useUrl } from "../lib/router.ts";
import { useSaved } from "../lib/saved.ts";
import { setTheme } from "../lib/theme.ts";
import type { Me } from "../lib/types.ts";
import { Boundary } from "./boundary.tsx";
import { Nav, NavSkeleton } from "./nav.tsx";
import { pages, sections } from "./pages.tsx";
import { Palette } from "./palette.tsx";
import { PersonMenu, signOut, THEMES } from "./person-menu.tsx";
import { Shortcuts } from "./shortcuts.tsx";

/** The menu beside the page. The page sits on top of the canvas as one quiet sheet. */
const Frame = ({ menu, children }: { menu: ReactNode; children: ReactNode }) => (
  <div className="flex h-full">
    {menu && <div className="hidden w-[224px] shrink-0 md:block">{menu}</div>}
    <main
      id="main"
      tabIndex={-1}
      className={`flex min-w-0 flex-1 flex-col overflow-hidden bg-panel outline-none md:my-2 md:mr-2 md:rounded-lg md:shadow-[0_0_0_1px_var(--line)] ${menu ? "" : "md:ml-2"}`}
    >
      {children}
    </main>
  </div>
);

const PageSkeleton = () => (
  <>
    <div className="flex h-[calc(var(--control)+17px)] shrink-0 items-center border-b border-line px-4">
      <Skeleton className="h-3 w-24" />
    </div>
    <SkeletonRows />
  </>
);

/** Shown while we find out who is signed in. */
export const ShellSkeleton = () => (
  <Frame menu={<NavSkeleton />}>
    <PageSkeleton />
  </Frame>
);

const Missing = ({ me, home }: { me: Me; home: boolean }) => (
  <>
    <PageHeader title={home ? "Home" : "Page not found"} />
    {home ? (
      <Empty
        title="Nothing has been shared with you yet"
        action={
          me.accessRequests && (
            <Button tone="primary" onClick={() => go("/access")}>
              Ask for a role
            </Button>
          )
        }
      >
        {me.accessRequests
          ? "Your role decides what you see here. An admin can give you one."
          : "Ask whoever looks after this app to give you a role."}
      </Empty>
    ) : (
      <Empty
        title="There's nothing at this address"
        action={<Button onClick={() => go("/")}>Go to the start page</Button>}
      >
        The link may be out of date, or you may not have access to it.
      </Empty>
    )}
  </>
);

export function Shell({ me }: { me: Me }) {
  const url = useUrl();
  const [open, setOpen] = useState<"search" | "shortcuts" | "menu" | null>(null);
  const [hidden, setHidden] = useSaved("menu.hidden", false);
  const close = () => setOpen(null);
  const unread = useUnread();

  const [section = "", ...rest] = url.pathname.slice(1).split("/").map(decodeURIComponent);
  const allowed = pages.filter((p) => p.show?.(me) ?? true);
  const page = allowed.find((p) => p.path === section);
  const groups = sections(me, useViews().data);
  const places = groups.flatMap((g) => g.places);
  // With one thing to open there is no home page, and the app starts there.
  const place = section ? places.find((p) => p.to === `/${section}/${rest[0]}`) : places[0];
  const here = page ? `/${section}` : (place?.to ?? url.pathname);
  const title = page?.label ?? place?.label ?? (section ? "Page not found" : "Home");

  useEffect(() => {
    document.title = `${title} · ${me.app}`;
  }, [title, me.app]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: choosing a page closes the drawer
  useEffect(close, [url.pathname]);

  useCommands([
    {
      label: "Search",
      keys: "mod+k",
      group: "Everywhere",
      keyOnly: true,
      run: () => setOpen("search"),
    },
    {
      label: "Keyboard shortcuts",
      keys: "?",
      group: "Everywhere",
      icon: Keyboard,
      run: () => setOpen("shortcuts"),
    },
    {
      label: hidden ? "Show the menu" : "Hide the menu",
      keys: "[",
      group: "Everywhere",
      icon: PanelLeft,
      run: () => setHidden(!hidden),
    },
    ...allowed
      .filter((p) => p.keys)
      .map((p) => ({
        label: `Go to ${p.label}`,
        keys: p.keys as string,
        group: "Everywhere",
        keyOnly: true,
        run: () => go(`/${p.path}`),
      })),
    ...THEMES.map((t) => ({
      label: `Theme: ${t.label.toLowerCase()}`,
      group: "Preferences",
      icon: t.icon,
      run: () => setTheme(t.value),
    })),
    ...(me.mfa.managedHere
      ? [{ label: "Sign out", group: "Preferences", icon: LogOut, run: () => void signOut() }]
      : []),
  ]);

  const nav = (
    <Nav
      me={me}
      sections={groups}
      pages={allowed.filter((p) => (p.place ?? "menu") === "menu")}
      here={here}
      onSearch={() => setOpen("search")}
      person={
        <PersonMenu
          me={me}
          pages={allowed.filter((p) => p.place === "account")}
          onShortcuts={() => setOpen("shortcuts")}
        />
      }
    />
  );
  const menuButton = (
    <IconButton
      label={unread ? `Show the menu, ${unread} unread notifications` : "Show the menu"}
      icon={hidden ? PanelLeft : MenuIcon}
      className={cx("-ml-2", !hidden && "md:hidden", unread > 0 && UNREAD_DOT)}
      onClick={() => (matchMedia("(width >= 48rem)").matches ? setHidden(false) : setOpen("menu"))}
    />
  );
  if (page?.alone) return <page.component me={me} rest={rest} />;
  return (
    <>
      <button
        type="button"
        onClick={() => document.getElementById("main")?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-60 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2 focus:shadow-popup"
      >
        Skip to content
      </button>
      <MenuButton value={menuButton}>
        <Frame menu={hidden ? null : nav}>
          <Boundary key={here}>
            <Suspense fallback={<PageSkeleton />}>
              {page ? (
                <page.component me={me} rest={rest} />
              ) : place ? (
                place.render(rest.slice(1))
              ) : (
                <Missing me={me} home={!section} />
              )}
            </Suspense>
          </Boundary>
        </Frame>
      </MenuButton>
      {open === "menu" && (
        <Sheet title="Menu" side="left" hideHeader onClose={close}>
          {nav}
        </Sheet>
      )}
      {open === "search" && <Palette me={me} pages={allowed} sections={groups} onClose={close} />}
      {open === "shortcuts" && <Shortcuts onClose={close} />}
    </>
  );
}
