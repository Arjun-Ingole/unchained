import {
  AppWindow,
  Bot,
  ChartNoAxesColumn,
  Component,
  FileUp,
  House,
  Inbox,
  KeyRound,
  type LucideIcon,
  ScrollText,
  Table2,
  UserRound,
  Users,
} from "lucide-react";
import { lazy, type ReactNode } from "react";
import { inSentence } from "../../core/words.ts";
import { AccessPage } from "../features/access/access-page.tsx";
import { useWaitingForMe } from "../features/access/use-access.ts";
import { AccountPage } from "../features/account/account-page.tsx";
import { AgentsPage } from "../features/agents/agents-page.tsx";
import { AuditPage } from "../features/audit/audit-page.tsx";
import { DashboardPage } from "../features/dashboards/dashboard-page.tsx";
import { HomePage } from "../features/home/home-page.tsx";
import { NotificationBell } from "../features/notifications/bell.tsx";
import { ConsentPage } from "../features/oauth/consent-page.tsx";
import { CustomPage } from "../features/pages/custom-page.tsx";
import { PeoplePage } from "../features/people/people-page.tsx";
import { ResourcePage } from "../features/records/resource-page.tsx";
import { RequestsPage } from "../features/requests/requests-page.tsx";
import { useRequests } from "../features/requests/use-requests.ts";
import { allPath, viewPath } from "../features/views/address.ts";
import type { View } from "../features/views/use-views.ts";
import type { Me } from "../lib/types.ts";

/** A page of the app. Add a feature by adding its page here. */
export interface Page {
  /** First part of the address, without a slash. "" is the home page. */
  path: string;
  label: string;
  icon: LucideIcon;
  /** "rest" holds the other parts of the address: /agents/12 gives ["12"]. */
  component: (props: { me: Me; rest: string[] }) => ReactNode;
  /** Hides the page from people who can't use it. The server still checks every request. */
  show?: (me: Me) => boolean;
  /** Where people find it. "account" is the menu under their name; "hidden" is nowhere. */
  place?: "menu" | "account" | "hidden";
  /** Fills the window, without the menu. For a question that has to be answered first. */
  alone?: true;
  /** Shortcut to go there, e.g. "g r". */
  keys?: string;
  /**
   * A hook that says whether the menu should show it yet. Left out, it always does. The palette
   * and its shortcut work either way.
   */
  useWanted?: (me: Me) => boolean;
  /** A hook for the number next to its name. Only count what needs this person's attention. */
  useCount?: () => number;
}

const Import = lazy(() => import("../features/import/import-page.tsx"));
const Gallery = lazy(() => import("./gallery.tsx"));

export const pages: Page[] = [
  {
    path: "",
    label: "Home",
    icon: House,
    component: HomePage,
    keys: "g h",
    // With one thing to open, the app opens it.
    show: (me) => me.resources.length > 0 && countPlaces(me) > 1,
  },
  {
    path: "requests",
    label: "Requests",
    icon: Inbox,
    component: RequestsPage,
    keys: "g r",
    useCount: () => useRequests().data?.filter((r) => r.canDecide).length ?? 0,
    useWanted: (me) => !!useRequests().data?.length || me.uses.requests,
  },
  {
    path: "agents",
    label: "Agents",
    icon: Bot,
    component: AgentsPage,
    keys: "g a",
    useWanted: (me) => me.uses.agents,
  },
  {
    path: "access",
    label: "Access",
    icon: KeyRound,
    component: AccessPage,
    show: (me) => me.accessRequests,
    useWanted: (me) => me.uses.access,
  },
  {
    path: "people",
    label: "People",
    icon: Users,
    component: PeoplePage,
    show: (me) => me.admin,
    keys: "g p",
    useCount: useWaitingForMe,
  },
  {
    path: "account",
    label: "Your account",
    icon: UserRound,
    component: AccountPage,
    show: (me) => me.mfa.managedHere,
    place: "account",
  },
  {
    path: "audit",
    label: "Audit log",
    icon: ScrollText,
    component: AuditPage,
    keys: "g l",
    show: (me) => me.auditor,
  },
  {
    path: "import",
    label: "Import",
    icon: FileUp,
    component: (props) => <Import {...props} />,
    place: "hidden",
  },
  {
    path: "oauth",
    label: "Connect a program",
    icon: KeyRound,
    component: ConsentPage,
    place: "hidden",
    alone: true,
  },
  {
    path: "_components",
    label: "Components",
    icon: Component,
    component: () => <Gallery />,
    show: (me) => me.dev,
    place: "hidden",
  },
];

/** One thing out of a group that differs per app and person, such as a resource. */
export interface Place {
  /** Its address, with exactly two parts: /r/invoices. */
  to: string;
  label: string;
  icon: LucideIcon;
  /** Named views of it, listed under it in the menu. */
  views?: { id: string; label: string; to: string }[];
  /** "rest" holds what follows: /r/invoices/12 gives ["12"]. */
  render: (rest: string[]) => ReactNode;
}

const countPlaces = (me: Me) => me.resources.length + me.dashboards.length + me.pages.length;

export interface Group {
  /** Unique, unlike its label: an app can call a group of lists "Tools" too. */
  key: string;
  label: string;
  places: Place[];
}

/** The groups under the pages in the menu. Empty ones are left out. */
export const sections = (me: Me, views: View[] = []): Group[] => [
  {
    key: "dashboards",
    label: "Dashboards",
    places: me.dashboards.map((d) => ({
      to: `/d/${d.name}`,
      label: d.label,
      icon: ChartNoAxesColumn,
      render: () => <DashboardPage name={d.name} title={d.label} me={me} />,
    })),
  },
  {
    key: "tools",
    label: "Tools",
    places: me.pages.map((p) => ({
      to: `/p/${p.name}`,
      label: p.label,
      icon: AppWindow,
      render: () => <CustomPage name={p.name} title={p.label} />,
    })),
  },
  // Lists without a group come last.
  ...[...Map.groupBy(me.resources, (r) => r.group ?? "")]
    .toSorted(([a], [b]) => Number(!a) - Number(!b))
    .map(([group, resources]) => ({
      key: `data ${group}`,
      label: group || (me.resources.some((r) => r.group) ? "Other" : "Data"),
      places: resources.map((r) => {
        const own = views.filter((v) => v.resource === r.name);
        return {
          to: `/r/${r.name}`,
          label: r.label,
          icon: Table2,
          views: [
            // The list itself opens with the first view, so this is the way around it.
            ...(own.some((v) => v.first)
              ? [{ id: "all", label: `All ${inSentence(r.label)}`, to: allPath(r.name) }]
              : []),
            ...own.map((v) => ({ id: v.id, label: v.name, to: viewPath(v) })),
          ],
          render: ([id]: string[]) => <ResourcePage resource={r} id={id} />,
        };
      }),
    })),
];

/** Parts of the shell that a feature can fill. */
export const slots: {
  /** Next to the app's name. An IconButton with a Popover fits. */
  bell?: (props: { me: Me }) => ReactNode;
} = { bell: NotificationBell };
