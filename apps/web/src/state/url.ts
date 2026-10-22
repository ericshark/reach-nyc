import type { DayProfile, TravelMode } from "@reach/engine";
import { DEFAULT_SETTINGS, useApp, type AppState } from "./store.ts";

const MODES: TravelMode[] = ["walk", "bike", "transit", "car"];
const DAYS: DayProfile[] = ["weekday", "saturday", "sunday"];

export function formatClock(seconds: number): string {
  const h = Math.floor(seconds / 3600) % 24;
  const m = Math.floor((seconds % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Everything needed to reproduce a view, compactly, for share links. */
export function stateToQuery(state: AppState): string {
  const params = new URLSearchParams();
  if (state.origin) {
    params.set("o", `${state.origin.lat.toFixed(5)},${state.origin.lon.toFixed(5)}`);
    if (state.origin.label) params.set("l", state.origin.label);
  }
  params.set("m", state.mode);
  params.set("d", state.day);
  params.set("t", formatClock(state.departure));
  params.set("c", String(state.cutoff));
  if (state.timing === "typical") params.set("typ", "1");
  if (state.settings.walkSpeed !== DEFAULT_SETTINGS.walkSpeed) params.set("ws", state.settings.walkSpeed.toFixed(2));
  if (state.settings.bikeProfile !== DEFAULT_SETTINGS.bikeProfile) params.set("bp", state.settings.bikeProfile);
  if (state.settings.stepFree) params.set("sf", "1");
  if (state.categories.length) params.set("p", state.categories.join(","));
  if (state.manifest) params.set("v", state.manifest.version);
  return params.toString();
}

export interface ParsedQuery {
  partial: Partial<AppState>;
  dataVersion: string | null;
}

export function queryToState(search: string): ParsedQuery {
  const params = new URLSearchParams(search);
  const partial: Partial<AppState> = {};
  const origin = params.get("o")?.split(",").map(Number);
  if (origin && origin.length === 2 && origin.every(Number.isFinite)) {
    partial.origin = { lat: origin[0], lon: origin[1], label: params.get("l") ?? "Shared location" };
  }
  const mode = params.get("m") as TravelMode | null;
  if (mode && MODES.includes(mode)) partial.mode = mode;
  const day = params.get("d") as DayProfile | null;
  if (day && DAYS.includes(day)) partial.day = day;
  const time = /^(\d{1,2}):(\d{2})$/.exec(params.get("t") ?? "");
  if (time && Number(time[1]) < 24 && Number(time[2]) < 60) partial.departure = Number(time[1]) * 3600 + Number(time[2]) * 60;
  const cutoff = Number(params.get("c"));
  if (cutoff >= 5 && cutoff <= 90) partial.cutoff = Math.round(cutoff);
  if (params.get("typ") === "1") partial.timing = "typical";
  const settings = { ...DEFAULT_SETTINGS };
  const walkSpeed = Number(params.get("ws"));
  if (walkSpeed >= 0.6 && walkSpeed <= 2) settings.walkSpeed = walkSpeed;
  if (params.get("bp") === "fast") settings.bikeProfile = "fast";
  if (params.get("sf") === "1") settings.stepFree = true;
  partial.settings = settings;
  const categories = params.get("p");
  if (categories) partial.categories = categories.split(",").filter(Boolean);
  return { partial, dataVersion: params.get("v") };
}

/** Keeps the address bar in sync so the current view is always shareable. */
export function syncUrl(): () => void {
  let timer: number | undefined;
  return useApp.subscribe((state, previous) => {
    const keys: (keyof AppState)[] = ["origin", "mode", "day", "departure", "cutoff", "timing", "settings", "categories", "manifest"];
    if (!keys.some((k) => state[k] !== previous[k])) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const query = stateToQuery(useApp.getState());
      const url = `${window.location.pathname}?${query}`;
      if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", url);
    }, 250);
  });
}
