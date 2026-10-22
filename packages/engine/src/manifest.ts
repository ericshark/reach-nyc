import type { Bounds } from "./geo.ts";
import type { DayProfile } from "./modes.ts";

export interface FeedSummary {
  id: string;
  label: string;
  license: string;
  url: string;
  status: "included" | "excluded";
  reason?: string;
  /** ISO date used for each day profile (may be a substitute for the representative date). */
  dates: Partial<Record<DayProfile, string>>;
  validThrough: string | null;
  lastModified: string | null;
}

export interface SourceSummary {
  id: string;
  label: string;
  url: string;
  license: string;
  lastModified: string | null;
  fetchedAt: string;
}

/** The published entry point for a city: what data exists, where it came from, and how old it is. */
export interface CityManifest {
  schema: 1;
  version: string;
  builtAt: string;
  city: {
    id: string;
    name: string;
    timezone: string;
    center: [number, number];
    bounds: Bounds;
  };
  files: {
    streets: string;
    stops: string;
    transit: Partial<Record<DayProfile, string>>;
    places: string;
    placeDetails: string;
    mask: string;
    routes: string;
    stations: string;
    neighborhoods: string;
    coverage: string;
  };
  sizes: Record<string, { bytes: number; compressedBytes: number }>;
  /** ISO dates whose schedules represent each day profile. */
  serviceDates: Record<DayProfile, string>;
  feeds: FeedSummary[];
  sources: SourceSummary[];
  notes: string[];
  stats: Record<string, number>;
  placeCounts: Record<string, number>;
}
