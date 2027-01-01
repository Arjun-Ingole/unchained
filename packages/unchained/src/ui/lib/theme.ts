import { useSyncExternalStore } from "react";
import { applyTheme, savedTheme, THEME_KEY, type Theme } from "./apply-theme.ts";

const listeners = new Set<() => void>();

export function setTheme(theme: Theme) {
  try {
    if (theme === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {}
  applyTheme(theme);
  for (const l of listeners) l();
}

const subscribe = (changed: () => void) => {
  // Another tab may change it too.
  const other = (e: StorageEvent) => {
    if (e.key !== THEME_KEY) return;
    applyTheme();
    changed();
  };
  listeners.add(changed);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(changed);
    window.removeEventListener("storage", other);
  };
};
export const useTheme = (): Theme => useSyncExternalStore(subscribe, savedTheme);
