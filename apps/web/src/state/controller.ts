import { maybeGunzip } from "@reach/engine";
import { engine, onComputeFailure, requestField } from "../engine/client.ts";
import { FIELD_MINUTES, useApp, type AppState, type PlaceDetails } from "./store.ts";
import { queryToState, syncUrl } from "./url.ts";

export const DATA_BASE = `${import.meta.env.BASE_URL}data/nyc`;

export async function fetchJsonGz<T>(file: string): Promise<T> {
  const response = await fetch(`${DATA_BASE}/${file}`);
  if (!response.ok) throw new Error(`Could not load ${file}`);
  const buffer = await maybeGunzip(new Uint8Array(await response.arrayBuffer()));
  return JSON.parse(new TextDecoder().decode(buffer)) as T;
}

const DEFAULT_ORIGIN = { lon: -73.99055, lat: 40.73583, label: "Union Square", detail: "Manhattan" };

const FAILURES: Record<string, string> = {
  "outside-coverage": "That spot is outside Reach's coverage. Reach currently covers New York City's five boroughs.",
  "no-street": "There's no walkable street near that spot. Try a point closer to a street or path.",
  "no-transit": "Transit schedules for that day aren't available in this data build.",
};

let computeVersion = 0;

async function recompute(): Promise<void> {
  const state = useApp.getState();
  if (!state.origin || !state.manifest) return;
  const version = ++computeVersion;
  const { origin, mode, day, departure, timing, settings } = state;
  const base = {
    lon: origin.lon,
    lat: origin.lat,
    day,
    departure,
    maxMinutes: FIELD_MINUTES,
    options: { ...settings, maxAccessWalk: 20 * 60, maxRides: 5 },
  };
  useApp.setState({ status: "computing" });

  if (mode === "transit" && !(await engine.hasTransit(day))) {
    // Show walking reach immediately while the schedules stream in.
    useApp.setState({ transitLoading: true });
    const preview = await requestField({ ...base, mode: "walk", timing: "exact" });
    if (preview && version === computeVersion) useApp.setState({ field: preview });
    const meta = await engine.loadTransit(day);
    useApp.setState({ transitMeta: meta, transitLoading: false });
    if (version !== computeVersion) return;
  }

  const exact = await requestField({ ...base, mode, timing: "exact" });
  if (version !== computeVersion) return;
  if (exact) useApp.setState({ field: exact, status: "ready", error: null });
  if (timing === "typical" && mode === "transit") {
    const typical = await requestField({ ...base, mode, timing: "typical" });
    if (typical && version === computeVersion) useApp.setState({ field: typical, status: "ready" });
  }
  if (version === computeVersion && useApp.getState().status === "computing") useApp.setState({ status: "ready" });
}

const INPUTS: (keyof AppState)[] = ["origin", "mode", "day", "departure", "timing", "settings", "manifest"];

export async function boot(): Promise<void> {
  const { partial, dataVersion } = queryToState(window.location.search);
  useApp.setState({ ...partial, origin: partial.origin ?? DEFAULT_ORIGIN });
  onComputeFailure((error) => useApp.setState({ status: "ready", notice: FAILURES[error] ?? `Couldn't compute that: ${error}` }));

  try {
    const { manifest, places } = await engine.init(`${DATA_BASE}/manifest.json`);
    const notice =
      dataVersion && dataVersion !== manifest.version
        ? "This link was made with older data. Results now reflect the latest schedules and maps, so they may differ slightly."
        : null;
    useApp.setState({ manifest, places, notice: notice ?? useApp.getState().notice });
  } catch (error) {
    useApp.setState({ status: "error", error: error instanceof Error ? error.message : String(error) });
    return;
  }

  syncUrl();
  let timer: number | undefined;
  useApp.subscribe((state, previous) => {
    if (!INPUTS.some((k) => state[k] !== previous[k])) return;
    // Light debounce so dragging the departure slider computes at a steady pace.
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void recompute(), state.departure !== previous.departure ? 60 : 0);
  });
  await recompute();
  void fetchJsonGz<PlaceDetails>(useApp.getState().manifest!.files.placeDetails).then((placeDetails) => useApp.setState({ placeDetails }));
}
