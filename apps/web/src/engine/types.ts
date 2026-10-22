import type { BikeProfile, CityManifest, DayProfile, FieldGrid, PlacesMeta, TravelMode } from "@reach/engine";

export type Timing = "exact" | "typical";

export interface ComputeRequest {
  id: number;
  lon: number;
  lat: number;
  mode: TravelMode;
  day: DayProfile;
  departure: number;
  maxMinutes: number;
  timing: Timing;
  options: { walkSpeed: number; bikeProfile: BikeProfile; stepFree: boolean; maxAccessWalk: number; maxRides: number };
}

export interface FieldPayload {
  id: number;
  mode: TravelMode;
  timing: Timing;
  grid: FieldGrid;
  placeSeconds: Float32Array;
  /** Reachable covered land area in km² by cutoff minutes. */
  areas: Record<number, number>;
  origin: { lon: number; lat: number };
  computeMs: number;
}

export interface PlaceIndex {
  lon: Int32Array;
  lat: Int32Array;
  category: Uint8Array;
  kind: Uint16Array;
  meta: PlacesMeta;
}

export interface InitResult {
  manifest: CityManifest;
  places: PlaceIndex;
}
