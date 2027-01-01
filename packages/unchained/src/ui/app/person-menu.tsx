import { ChevronsUpDown, Keyboard, LogOut, Monitor, Moon, Sun, SunMoon } from "lucide-react";
import {
  Avatar,
  Icon,
  Menu,
  MenuChoice,
  MenuItem,
  MenuSeparator,
  Submenu,
} from "../components/index.ts";
import { api, queryClient } from "../lib/api.ts";
import { words } from "../lib/format.ts";
import { go } from "../lib/router.ts";
import { setTheme, useTheme } from "../lib/theme.ts";
import type { Me } from "../lib/types.ts";
import type { Page } from "./pages.tsx";

export const THEMES = [
  { value: "system", label: "Same as device", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
] as const;

export async function signOut() {
  await api("logout", "POST");
  go("/");
  await queryClient.resetQueries();
}

export function PersonMenu({
  me,
  pages,
  onShortcuts,
}: {
  me: Me;
  /** Pages about the person, such as sign-in and security. */
  pages: Page[];
  onShortcuts: () => void;
}) {
  const theme = useTheme();
  const { name, email, roles } = me.user;
  return (
    <Menu
      side="top"
      trigger={
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-active/70 data-popup-open:bg-active"
        >
          <Avatar name={name} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium leading-4">{name}</span>
            <span className="block truncate text-small text-ink-3">
              {roles.map(words).join(", ") || "No roles"}
            </span>
          </span>
          <span className="sr-only">Your menu</span>
          <Icon of={ChevronsUpDown} className="size-3.5 text-ink-3" />
        </button>
      }
    >
      <p className="max-w-52 truncate px-2 py-1.5 text-small text-ink-3">{email}</p>
      {pages.map((p) => (
        <MenuItem key={p.path} icon={p.icon} to={`/${p.path}`} keys={p.keys}>
          {p.label}
        </MenuItem>
      ))}
      <Submenu label="Theme" icon={SunMoon}>
        <MenuChoice label="Theme" value={theme} onChange={setTheme} options={[...THEMES]} />
      </Submenu>
      <MenuItem icon={Keyboard} keys="?" onSelect={onShortcuts}>
        Keyboard shortcuts
      </MenuItem>
      {me.mfa.managedHere && (
        <>
          <MenuSeparator />
          <MenuItem icon={LogOut} onSelect={signOut}>
            Sign out
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
