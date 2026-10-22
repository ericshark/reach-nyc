import { useEffect, useSyncExternalStore } from "react";
import type { Theme } from "../map/colors.ts";

export type ThemePreference = "system" | "light" | "dark";
const KEY = "reach.theme";
const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

let preference = readPreference();

export function resolvedTheme(): Theme {
  return preference === "system" ? (media.matches ? "dark" : "light") : preference;
}

export function setThemePreference(next: ThemePreference) {
  preference = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Storage can be unavailable (private mode); the choice still applies for this visit.
  }
  listeners.forEach((l) => l());
}

media.addEventListener("change", () => listeners.forEach((l) => l()));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, () => preference);
}

export function useTheme(): Theme {
  const theme = useSyncExternalStore(subscribe, resolvedTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return theme;
}
