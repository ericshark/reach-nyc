export const E6 = 1e6;
const RAD = Math.PI / 180;
const EARTH_CIRCUMFERENCE = 40075016.686;

/** Web Mercator in MapLibre's world units: (0,0) top-left, (1,1) bottom-right. */
export function mercatorX(lon: number): number {
  return (180 + lon) / 360;
}

export function mercatorY(lat: number): number {
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))) / 360;
}

export function lonFromMercatorX(x: number): number {
  return x * 360 - 180;
}

export function latFromMercatorY(y: number): number {
  const y2 = 180 - y * 360;
  return (360 / Math.PI) * Math.atan(Math.exp(y2 * RAD)) - 90;
}

/** Ground meters spanned by one Mercator world unit at a latitude. */
export function metersPerMercatorUnit(lat: number): number {
  return EARTH_CIRCUMFERENCE * Math.cos(lat * RAD);
}

/**
 * Flat-earth distance scale for a city-sized area (the "cheap ruler" WGS84 approximation).
 * Error stays well under 0.1% across New York City, far below other modeling error.
 */
export class LocalRuler {
  readonly kx: number;
  readonly ky: number;

  constructor(latitude: number) {
    const re = 6378.137;
    const fe = 1 / 298.257223563;
    const e2 = fe * (2 - fe);
    const m = RAD * re * 1000;
    const coslat = Math.cos(latitude * RAD);
    const w2 = 1 / (1 - e2 * (1 - coslat * coslat));
    const w = Math.sqrt(w2);
    this.kx = m * w * coslat;
    this.ky = m * w * w2 * (1 - e2);
  }

  distance(lon1: number, lat1: number, lon2: number, lat2: number): number {
    const dx = (lon2 - lon1) * this.kx;
    const dy = (lat2 - lat1) * this.ky;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * Projects point P onto segment AB. Returns the clamped fraction along AB and the
   * distance in meters from P to the projected point.
   */
  projectOnSegment(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): { t: number; distance: number } {
    const x = (px - ax) * this.kx;
    const y = (py - ay) * this.ky;
    const dx = (bx - ax) * this.kx;
    const dy = (by - ay) * this.ky;
    const lengthSq = dx * dx + dy * dy;
    let t = lengthSq > 0 ? (x * dx + y * dy) / lengthSq : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - t * dx;
    const ey = y - t * dy;
    return { t, distance: Math.sqrt(ex * ex + ey * ey) };
  }
}

export interface LonLat {
  lon: number;
  lat: number;
}

export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export function pointInRing(lon: number, lat: number, ring: ArrayLike<number>[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
