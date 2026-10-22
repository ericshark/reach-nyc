import { contours } from "d3-contour";
import { latFromMercatorY, lonFromMercatorX } from "./geo.ts";
import { UNREACHED_MINUTES, type FieldGrid } from "./raster.ts";

export interface ContourFeature {
  type: "Feature";
  properties: { minutes: number };
  geometry: { type: "MultiPolygon"; coordinates: number[][][][] };
}

export interface ContourCollection {
  type: "FeatureCollection";
  features: ContourFeature[];
}

/**
 * Isochrone polygons (areas reachable within each cutoff) from the field grid, using
 * marching squares with linear interpolation. Values are negated because d3-contour
 * encloses values at or above each threshold.
 */
export function fieldContours(grid: FieldGrid, cutoffsMinutes: number[]): ContourCollection {
  if (!grid.width || !grid.height) return { type: "FeatureCollection", features: [] };
  // A one-cell unreached border guarantees closed rings at the grid edge.
  const width = grid.width + 2;
  const height = grid.height + 2;
  const values = new Float64Array(width * height).fill(-UNREACHED_MINUTES);
  for (let row = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++) {
      values[(row + 1) * width + col + 1] = -grid.minutes[row * grid.width + col];
    }
  }
  const generator = contours()
    .size([width, height])
    .smooth(true)
    .thresholds(cutoffsMinutes.map((m) => -m));
  const toLonLat = (point: number[]) => {
    // Grid values sit at cell centers; undo the one-cell border.
    const mx = grid.x0 + (point[0] - 1) * grid.cell;
    const my = grid.y0 + (point[1] - 1) * grid.cell;
    return [round6(lonFromMercatorX(mx)), round6(latFromMercatorY(my))];
  };
  const features: ContourFeature[] = generator(Array.from(values)).map((multi, i) => ({
    type: "Feature",
    properties: { minutes: cutoffsMinutes[i] },
    geometry: {
      type: "MultiPolygon",
      coordinates: multi.coordinates.map((polygon) =>
        polygon.map((ring) => simplifyRing(ring.map(toLonLat), 2e-5)),
      ),
    },
  }));
  return { type: "FeatureCollection", features };
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Removes nearly collinear points to keep contour GeoJSON small (tolerance in degrees). */
function simplifyRing(ring: number[][], tolerance: number): number[][] {
  if (ring.length <= 8) return ring;
  const out = [ring[0]];
  for (let i = 1; i < ring.length - 1; i++) {
    const a = out[out.length - 1];
    const b = ring[i];
    const c = ring[i + 1];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (length === 0 || Math.abs(cross) / length > tolerance) out.push(b);
  }
  out.push(ring[ring.length - 1]);
  return out.length >= 4 ? out : ring;
}
