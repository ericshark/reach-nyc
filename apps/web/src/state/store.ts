import { create } from "zustand";
import type { BikeProfile, CityManifest, DayProfile, Journey, StopsMeta, TravelMode } from "@reach/engine";
import type { FieldPayload, PlaceIndex, Timing } from "../engine/types.ts";

export interface Origin {
  lon: number;
  lat: number;
  label: string;
  /** Secondary text such as the borough or "Your location". */
  detail?: string;
}

export interface PlaceDetails {
  sources: string[];
  name: string[];
  address: string[];
  hours: string[];
  website: string[];
  phone: string[];
  detail: string[];
  source: number[];
  flags: number[];
}

export type Status = "booting" | "ready" | "computing" | "error";

export interface Settings {
  walkSpeed: number;
  bikeProfile: BikeProfile;
  stepFree: boolean;
}

export interface HoverInfo {
  lon: number;
  lat: number;
  minutes: number | null;
  x: number;
  y: number;
}

export interface AppState {
  status: Status;
  error: string | null;
  notice: string | null;
  manifest: CityManifest | null;
  places: PlaceIndex | null;
  placeDetails: PlaceDetails | null;
  transitMeta: StopsMeta | null;
  transitLoading: boolean;

  origin: Origin | null;
  mode: TravelMode;
  day: DayProfile;
  /** Seconds since midnight. */
  departure: number;
  /** Highlighted travel-time limit in minutes. */
  cutoff: number;
  timing: Timing;
  settings: Settings;
  categories: string[];
  selectedPlace: number | null;

  field: FieldPayload | null;
  hover: HoverInfo | null;
  hoverJourney: Journey | null;
  sheet: "peek" | "half" | "full";

  set: (partial: Partial<AppState>) => void;
}

export const DEFAULT_SETTINGS: Settings = { walkSpeed: 1.3, bikeProfile: "comfortable", stepFree: false };

export const useApp = create<AppState>((set) => ({
  status: "booting",
  error: null,
  notice: null,
  manifest: null,
  places: null,
  placeDetails: null,
  transitMeta: null,
  transitLoading: false,
  origin: null,
  mode: "transit",
  day: "weekday",
  departure: 8 * 3600 + 30 * 60,
  cutoff: 30,
  timing: "exact",
  settings: DEFAULT_SETTINGS,
  categories: ["grocery", "pharmacy", "health", "park", "school"],
  selectedPlace: null,
  field: null,
  hover: null,
  hoverJourney: null,
  sheet: "half",
  set: (partial) => set(partial),
}));

/** Upper bound of the computed field; the cutoff slider moves freely below it. */
export const FIELD_MINUTES = 90;
