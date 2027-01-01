export type Theme = "system" | "light" | "dark";

export const THEME_KEY = "unchained.theme";

export function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system"; // Storage can be blocked by the browser's privacy settings.
  }
}

/** Puts a theme on the page. styles.css does the rest. */
export function applyTheme(theme = savedTheme()) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}
