export const THEME_COOKIE = "unrift_theme";
export type ThemePreference = "light" | "dark" | "system";

export function normalizeTheme(value: string | undefined | null): ThemePreference {
  if (value === "light" || value === "dark" || value === "system") return value;
  return "system";
}
