import type { Bounds } from "@reach/engine";

export interface FeedConfig {
  id: string;
  label: string;
  url: string;
  /** Shown on the methodology page. */
  license: string;
  /** Overrides GTFS agency names (e.g. one label for six MTA bus feeds). */
  agencyLabel?: string;
}

export interface OpenDataSource {
  id: string;
  label: string;
  url: string;
  license: string;
}

export interface CityConfig {
  id: string;
  name: string;
  /** IANA timezone of the transit schedules. */
  timezone: string;
  bounds: Bounds;
  center: [number, number];
  osm: OpenDataSource;
  /** Polygons that include water (bridges, ferry piers) and define the routing area. */
  routingArea: OpenDataSource & { nameField: string };
  /** Land within the coverage area, used to mask water out of travel-time fields. */
  land: OpenDataSource;
  neighborhoods: OpenDataSource & { nameField: string; idField: string; groupField: string; residentialField?: string };
  feeds: FeedConfig[];
  /**
   * Driving zones (value = Zone id); later entries win. A point is in a zone when it lies in
   * the routing-area feature named `areaName` and, if given, inside `ring` ([lon, lat][]).
   */
  drivingZones: { zone: number; label: string; areaName?: string; ring?: [number, number][] }[];
  places: PlaceSources;
}

export interface PlaceSources {
  foodStores?: OpenDataSource;
  facilities?: OpenDataSource;
  parks?: OpenDataSource;
}
