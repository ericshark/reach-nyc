import { encodeBundle, type Bounds } from "@reach/engine";
import type { CityConfig } from "../city.ts";
import { simplifyLine } from "../gtfs/compile.ts";
import { rasterizeMercator, type AreaFeature } from "../geo/polygons.ts";

/** Land-and-coverage mask for the browser, about 20 m per cell. */
export function buildMask(land: AreaFeature[], bounds: Bounds): Uint8Array {
  const { meta, bits } = rasterizeMercator(land, bounds, 20);
  return encodeBundle(meta, { bits: { data: bits } });
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Simplified polygons for display, search and "which neighborhood is this". */
export function buildNeighborhoods(city: CityConfig, features: AreaFeature[]) {
  const config = city.neighborhoods;
  return {
    type: "FeatureCollection" as const,
    features: features.map((feature) => {
      const p = feature.properties;
      return {
        type: "Feature" as const,
        properties: {
          id: p[config.idField],
          name: p[config.nameField],
          borough: p[config.groupField],
          // NTA type 0 is a residential neighborhood; others are parks, airports, cemeteries.
          residential: config.residentialField ? p[config.residentialField] === "0" : true,
        },
        geometry: {
          type: "MultiPolygon" as const,
          coordinates: feature.polygons
            .map((polygon) =>
              polygon
                .map((ring) => simplifyLine(ring as [number, number][], 8 / 111000).map(([x, y]) => [round5(x), round5(y)]))
                .filter((ring) => ring.length >= 4),
            )
            .filter((polygon) => polygon.length > 0),
        },
      };
    }),
  };
}

/** Outline of covered land for the "outside coverage" mask drawn on the map. */
export function buildCoverageOutline(land: AreaFeature[]) {
  return {
    type: "FeatureCollection" as const,
    features: land.map((feature) => ({
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "MultiPolygon" as const,
        coordinates: feature.polygons
          .map((polygon) =>
            polygon
              .map((ring) => simplifyLine(ring as [number, number][], 6 / 111000).map(([x, y]) => [round5(x), round5(y)]))
              .filter((ring) => ring.length >= 4),
          )
          .filter((polygon) => polygon.length > 0),
      },
    })),
  };
}
