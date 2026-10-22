import { E6, latFromMercatorY, mercatorX, mercatorY, metersPerMercatorUnit } from "./geo.ts";
import type { StreetGraph } from "./graph.ts";

/** Minutes value used for "not reachable" so texture filtering and contours stay smooth. */
export const UNREACHED_MINUTES = 255;

export interface MaskMeta {
  /** Mercator position of the top-left corner. */
  x0: number;
  y0: number;
  /** Cell size in Mercator units. */
  cell: number;
  width: number;
  height: number;
}

/** Bit raster of land inside the coverage area (1 = covered land). */
export class CoverageMask {
  readonly meta: MaskMeta;
  private readonly bits: Uint8Array;

  constructor(meta: MaskMeta, bits: Uint8Array) {
    this.meta = meta;
    this.bits = bits;
  }

  coversCell(col: number, row: number): boolean {
    const index = row * this.meta.width + col;
    return (this.bits[index >> 3] & (1 << (index & 7))) !== 0;
  }

  covers(mx: number, my: number): boolean {
    const { x0, y0, cell, width, height } = this.meta;
    const col = Math.floor((mx - x0) / cell);
    const row = Math.floor((my - y0) / cell);
    if (col < 0 || row < 0 || col >= width || row >= height) return false;
    const index = row * width + col;
    return (this.bits[index >> 3] & (1 << (index & 7))) !== 0;
  }

  coversLonLat(lon: number, lat: number): boolean {
    return this.covers(mercatorX(lon), mercatorY(lat));
  }
}

export interface FieldGrid {
  width: number;
  height: number;
  /** Mercator coordinates of the grid's top-left corner and the size of one cell. */
  x0: number;
  y0: number;
  cell: number;
  /** Travel time in minutes per cell; UNREACHED_MINUTES where unreachable or not covered. */
  minutes: Float32Array;
}

export interface RasterOptions {
  maxSeconds: number;
  cellMeters: number;
  /** How far people may walk off the mapped street network (into blocks, plazas). */
  spillMeters: number;
  walkSpeed: number;
  /** Per-segment travel speed used between the segment's end nodes. */
  segmentSpeed: Float32Array;
  mask?: CoverageMask;
  maxCells?: number;
}

const geometryCache = new WeakMap<StreetGraph, { mx: Float32Array; my: Float32Array }>();

/** Shape points in Mercator relative to the graph origin, computed once per graph. */
function shapeMercator(graph: StreetGraph) {
  let cached = geometryCache.get(graph);
  if (!cached) {
    const count = graph.geomLon.length;
    const mx = new Float32Array(count);
    const my = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      mx[i] = mercatorX(graph.geomLon[i] / E6) - graph.originX;
      my[i] = mercatorY(graph.geomLat[i] / E6) - graph.originY;
    }
    cached = { mx, my };
    geometryCache.set(graph, cached);
  }
  return cached;
}

/**
 * Turns per-node travel times into a raster travel-time field: interpolate along every
 * street segment, then let people walk a short distance off the network so blocks fill
 * in, then clear anything outside covered land (rivers, harbors, other states).
 */
export function rasterize(graph: StreetGraph, nodeSeconds: Float32Array, options: RasterOptions): FieldGrid {
  const { maxSeconds, walkSpeed, segmentSpeed, spillMeters } = options;
  const { nodeMx, nodeMy } = graph;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let n = 0; n < graph.nodeCount; n++) {
    if (nodeSeconds[n] > maxSeconds) continue;
    const x = nodeMx[n];
    const y = nodeMy[n];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (minX === Infinity) {
    return { width: 0, height: 0, x0: 0, y0: 0, cell: 1, minutes: new Float32Array(0) };
  }

  const centerLat = latFromMercatorY(graph.originY + (minY + maxY) / 2);
  const metersPerUnit = metersPerMercatorUnit(centerLat);
  let cell = options.cellMeters / metersPerUnit;
  const margin = (spillMeters + options.cellMeters * 2) / metersPerUnit;
  minX -= margin;
  minY -= margin;
  maxX += margin;
  maxY += margin;
  const maxCells = options.maxCells ?? 2400 * 2400;
  let width = Math.ceil((maxX - minX) / cell);
  let height = Math.ceil((maxY - minY) / cell);
  if (width * height > maxCells) {
    cell *= Math.sqrt((width * height) / maxCells);
    width = Math.ceil((maxX - minX) / cell);
    height = Math.ceil((maxY - minY) / cell);
  }
  const cellMeters = cell * metersPerUnit;
  const seconds = new Float32Array(width * height).fill(Infinity);
  const inverseCell = 1 / cell;

  const shapes = shapeMercator(graph);
  const { geomOffsets, segA, segB, segLength } = graph;
  const shapeX = shapes.mx;
  const shapeY = shapes.my;
  // Reused polyline buffers (x, y per vertex) to avoid allocating per segment.
  let px = new Float64Array(64);
  let py = new Float64Array(64);
  for (let s = 0; s < graph.segmentCount; s++) {
    const a = segA[s];
    const b = segB[s];
    const ta = nodeSeconds[a];
    const tb = nodeSeconds[b];
    if (!(ta <= maxSeconds || tb <= maxSeconds)) continue;
    const speed = segmentSpeed[s] > walkSpeed ? segmentSpeed[s] : walkSpeed;
    const length = segLength[s];
    const g0 = geomOffsets[s];
    const g1 = geomOffsets[s + 1];
    const count = g1 - g0 + 2;
    if (count > px.length) {
      px = new Float64Array(count * 2);
      py = new Float64Array(count * 2);
    }
    px[0] = nodeMx[a];
    py[0] = nodeMy[a];
    for (let k = g0; k < g1; k++) {
      px[k - g0 + 1] = shapeX[k];
      py[k - g0 + 1] = shapeY[k];
    }
    px[count - 1] = nodeMx[b];
    py[count - 1] = nodeMy[b];

    let total = 0;
    for (let k = 1; k < count; k++) {
      const dx = px[k] - px[k - 1];
      const dy = py[k] - py[k - 1];
      total += Math.sqrt(dx * dx + dy * dy);
    }
    const metersPerMercator = total > 0 ? length / total : 0;
    let along = 0;
    for (let k = 1; k < count; k++) {
      const x0 = px[k - 1];
      const y0 = py[k - 1];
      const dx = px[k] - x0;
      const dy = py[k] - y0;
      const piece = Math.sqrt(dx * dx + dy * dy);
      const steps = Math.max(1, Math.ceil(piece * inverseCell * 2));
      for (let j = k === 1 ? 0 : 1; j <= steps; j++) {
        const f = j / steps;
        const dA = (along + piece * f) * metersPerMercator;
        const fromA = ta + dA / speed;
        const fromB = tb + (length - dA) / speed;
        const t = fromA < fromB ? fromA : fromB;
        if (t > maxSeconds) continue;
        const col = ((x0 + dx * f - minX) * inverseCell) | 0;
        const row = ((y0 + dy * f - minY) * inverseCell) | 0;
        if (col < 0 || row < 0 || col >= width || row >= height) continue;
        const i = row * width + col;
        if (t < seconds[i]) seconds[i] = t;
      }
      along += piece;
    }
  }

  spill(seconds, width, height, cellMeters, spillMeters, walkSpeed);

  const minutes = new Float32Array(width * height);
  const mask = options.mask;
  const x0 = graph.originX + minX;
  const y0 = graph.originY + minY;
  // Map each grid column and row to a mask column and row once, instead of per cell.
  let maskCols: Int32Array | null = null;
  let maskRows: Int32Array | null = null;
  if (mask) {
    const m = mask.meta;
    maskCols = new Int32Array(width);
    maskRows = new Int32Array(height);
    for (let col = 0; col < width; col++) {
      const c = Math.floor((x0 + (col + 0.5) * cell - m.x0) / m.cell);
      maskCols[col] = c >= 0 && c < m.width ? c : -1;
    }
    for (let row = 0; row < height; row++) {
      const r = Math.floor((y0 + (row + 0.5) * cell - m.y0) / m.cell);
      maskRows[row] = r >= 0 && r < m.height ? r : -1;
    }
  }
  for (let row = 0; row < height; row++) {
    const maskRow = maskRows ? maskRows[row] : 0;
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      const t = seconds[i];
      let covered = t <= maxSeconds;
      if (covered && mask) {
        const maskCol = maskCols![col];
        covered = maskRow >= 0 && maskCol >= 0 && mask.coversCell(maskCol, maskRow);
      }
      minutes[i] = covered ? t / 60 : UNREACHED_MINUTES;
    }
  }
  return { width, height, x0, y0, cell, minutes };
}

/**
 * Two-pass chamfer propagation of walking time into cells near the street network,
 * bounded by `spillMeters` from the nearest street sample.
 */
function spill(
  seconds: Float32Array,
  width: number,
  height: number,
  cellMeters: number,
  spillMeters: number,
  walkSpeed: number,
): void {
  const distance = new Float32Array(width * height);
  for (let i = 0; i < seconds.length; i++) distance[i] = seconds[i] === Infinity ? Infinity : 0;
  const straight = cellMeters;
  const diagonal = cellMeters * Math.SQRT2;
  const straightTime = straight / walkSpeed;
  const diagonalTime = diagonal / walkSpeed;
  // Forward pass: neighbors to the left and above.
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      let best = seconds[i];
      let bestDistance = distance[i];
      if (col > 0 && distance[i - 1] + straight <= spillMeters && seconds[i - 1] + straightTime < best) {
        best = seconds[i - 1] + straightTime;
        bestDistance = distance[i - 1] + straight;
      }
      if (row > 0) {
        const up = i - width;
        if (distance[up] + straight <= spillMeters && seconds[up] + straightTime < best) {
          best = seconds[up] + straightTime;
          bestDistance = distance[up] + straight;
        }
        if (col > 0 && distance[up - 1] + diagonal <= spillMeters && seconds[up - 1] + diagonalTime < best) {
          best = seconds[up - 1] + diagonalTime;
          bestDistance = distance[up - 1] + diagonal;
        }
        if (col < width - 1 && distance[up + 1] + diagonal <= spillMeters && seconds[up + 1] + diagonalTime < best) {
          best = seconds[up + 1] + diagonalTime;
          bestDistance = distance[up + 1] + diagonal;
        }
      }
      seconds[i] = best;
      distance[i] = bestDistance;
    }
  }
  // Backward pass: neighbors to the right and below.
  for (let row = height - 1; row >= 0; row--) {
    for (let col = width - 1; col >= 0; col--) {
      const i = row * width + col;
      let best = seconds[i];
      let bestDistance = distance[i];
      if (col < width - 1 && distance[i + 1] + straight <= spillMeters && seconds[i + 1] + straightTime < best) {
        best = seconds[i + 1] + straightTime;
        bestDistance = distance[i + 1] + straight;
      }
      if (row < height - 1) {
        const down = i + width;
        if (distance[down] + straight <= spillMeters && seconds[down] + straightTime < best) {
          best = seconds[down] + straightTime;
          bestDistance = distance[down] + straight;
        }
        if (col < width - 1 && distance[down + 1] + diagonal <= spillMeters && seconds[down + 1] + diagonalTime < best) {
          best = seconds[down + 1] + diagonalTime;
          bestDistance = distance[down + 1] + diagonal;
        }
        if (col > 0 && distance[down - 1] + diagonal <= spillMeters && seconds[down - 1] + diagonalTime < best) {
          best = seconds[down - 1] + diagonalTime;
          bestDistance = distance[down - 1] + diagonal;
        }
      }
      seconds[i] = best;
      distance[i] = bestDistance;
    }
  }
}

/** Reachable covered land area (km²) within each cutoff, computed from the field grid. */
export function reachableArea(grid: FieldGrid, cutoffsMinutes: number[]): number[] {
  const areas = cutoffsMinutes.map(() => 0);
  for (let row = 0; row < grid.height; row++) {
    const lat = latFromMercatorY(grid.y0 + (row + 0.5) * grid.cell);
    const side = grid.cell * metersPerMercatorUnit(lat);
    const cellKm2 = (side * side) / 1e6;
    for (let col = 0; col < grid.width; col++) {
      const t = grid.minutes[row * grid.width + col];
      if (t >= UNREACHED_MINUTES) continue;
      for (let c = 0; c < cutoffsMinutes.length; c++) if (t <= cutoffsMinutes[c]) areas[c] += cellKm2;
    }
  }
  return areas;
}

/** Travel minutes at a location from a field grid (bilinear), or null when unreached. */
export function sampleGrid(grid: FieldGrid, lon: number, lat: number): number | null {
  if (!grid.width) return null;
  const gx = (mercatorX(lon) - grid.x0) / grid.cell - 0.5;
  const gy = (mercatorY(lat) - grid.y0) / grid.cell - 0.5;
  const col = Math.floor(gx);
  const row = Math.floor(gy);
  if (col < 0 || row < 0 || col >= grid.width - 1 || row >= grid.height - 1) return null;
  const fx = gx - col;
  const fy = gy - row;
  const at = (c: number, r: number) => grid.minutes[r * grid.width + c];
  const v =
    at(col, row) * (1 - fx) * (1 - fy) +
    at(col + 1, row) * fx * (1 - fy) +
    at(col, row + 1) * (1 - fx) * fy +
    at(col + 1, row + 1) * fx * fy;
  return v >= UNREACHED_MINUTES - 1 ? null : v;
}
