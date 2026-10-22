import { mercatorX, mercatorY, metersPerMercatorUnit, pointInRing, type Bounds, type MaskMeta } from "@reach/engine";

/** GeoJSON MultiPolygon coordinates: polygons → rings → [lon, lat]. */
export type MultiPolygon = number[][][][];

export interface AreaFeature {
  properties: Record<string, string>;
  polygons: MultiPolygon;
  bounds: Bounds;
}

export function boundsOf(polygons: MultiPolygon): Bounds {
  const b = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const polygon of polygons)
    for (const ring of polygon)
      for (const [lon, lat] of ring) {
        b.west = Math.min(b.west, lon);
        b.east = Math.max(b.east, lon);
        b.south = Math.min(b.south, lat);
        b.north = Math.max(b.north, lat);
      }
  return b;
}

export function readAreaFeatures(geojson: {
  features: { properties: Record<string, string>; geometry: { type: string; coordinates: unknown } | null }[];
}): AreaFeature[] {
  const features: AreaFeature[] = [];
  for (const feature of geojson.features) {
    if (!feature.geometry) continue;
    const polygons =
      feature.geometry.type === "Polygon"
        ? [feature.geometry.coordinates as number[][][]]
        : feature.geometry.type === "MultiPolygon"
          ? (feature.geometry.coordinates as MultiPolygon)
          : null;
    if (!polygons) continue;
    features.push({ properties: feature.properties ?? {}, polygons, bounds: boundsOf(polygons) });
  }
  return features;
}

/** Even-odd point-in-polygon over all rings (outer rings and holes). */
export function insidePolygons(lon: number, lat: number, polygons: MultiPolygon): boolean {
  let inside = false;
  for (const polygon of polygons) for (const ring of polygon) if (pointInRing(lon, lat, ring)) inside = !inside;
  return inside;
}

export function insideFeature(lon: number, lat: number, feature: AreaFeature): boolean {
  const b = feature.bounds;
  if (lon < b.west || lon > b.east || lat < b.south || lat > b.north) return false;
  return insidePolygons(lon, lat, feature.polygons);
}

/**
 * Scanline rasterization of polygons into a bit mask aligned to Web Mercator, so the
 * browser can test coverage per field cell without polygon math. Edges are bucketed by row,
 * which keeps detailed shorelines (millions of vertices) fast.
 */
export function rasterizeMercator(features: AreaFeature[], bounds: Bounds, cellMeters: number): { meta: MaskMeta; bits: Uint8Array } {
  const centerLat = (bounds.south + bounds.north) / 2;
  const cell = cellMeters / metersPerMercatorUnit(centerLat);
  const x0 = mercatorX(bounds.west);
  const y0 = mercatorY(bounds.north);
  const width = Math.ceil((mercatorX(bounds.east) - x0) / cell);
  const height = Math.ceil((mercatorY(bounds.south) - y0) / cell);
  const counts = new Uint32Array(height + 1);

  const forEachEdge = (visit: (ax: number, ay: number, bx: number, by: number) => void) => {
    for (const feature of features)
      for (const polygon of feature.polygons)
        for (const ring of polygon)
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            visit(
              (mercatorX(ring[j][0]) - x0) / cell,
              (mercatorY(ring[j][1]) - y0) / cell,
              (mercatorX(ring[i][0]) - x0) / cell,
              (mercatorY(ring[i][1]) - y0) / cell,
            );
          }
  };
  // Row r samples at y = r + 0.5; an edge crosses it if the endpoints straddle that line.
  const rowRange = (ay: number, by: number): [number, number] => {
    const lo = Math.min(ay, by);
    const hi = Math.max(ay, by);
    return [Math.max(0, Math.ceil(lo - 0.5)), Math.min(height - 1, Math.ceil(hi - 0.5) - 1)];
  };
  forEachEdge((_ax, ay, _bx, by) => {
    if (ay === by) return;
    const [r0, r1] = rowRange(ay, by);
    for (let r = r0; r <= r1; r++) counts[r + 1]++;
  });
  for (let r = 0; r < height; r++) counts[r + 1] += counts[r];
  const crossings = new Float64Array(counts[height]);
  const cursor = counts.slice(0, height);
  forEachEdge((ax, ay, bx, by) => {
    if (ay === by) return;
    const [r0, r1] = rowRange(ay, by);
    for (let r = r0; r <= r1; r++) {
      const y = r + 0.5;
      crossings[cursor[r]++] = ax + ((y - ay) / (by - ay)) * (bx - ax);
    }
  });

  const bits = new Uint8Array(Math.ceil((width * height) / 8));
  for (let r = 0; r < height; r++) {
    const row = crossings.subarray(counts[r], counts[r + 1]).sort();
    for (let k = 0; k + 1 < row.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(row[k] - 0.5));
      const c1 = Math.min(width - 1, Math.floor(row[k + 1] - 0.5));
      for (let c = c0; c <= c1; c++) {
        const index = r * width + c;
        bits[index >> 3] |= 1 << (index & 7);
      }
    }
  }
  return { meta: { x0, y0, cell, width, height }, bits };
}
