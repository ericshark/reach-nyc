import { Bundle } from "./bundle.ts";
import { E6, LocalRuler, mercatorX, mercatorY, type Bounds } from "./geo.ts";
import { GridIndex } from "./spatial.ts";

/** Bits on a directed edge saying who may traverse it in that direction. */
export const EdgeMode = {
  WALK: 1,
  BIKE: 2,
  CAR: 4,
  /** A cyclist may push the bike here (sidewalks, plazas, against one-way flow). */
  BIKE_PUSH: 8,
} as const;

/** Road classes, mostly OSM `highway=*` values. The index is the stored class id. */
export const ROAD_CLASSES = [
  "unknown",
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "pedestrian",
  "footway",
  "sidewalk",
  "crossing",
  "path",
  "cycleway",
  "steps",
  "track",
  "corridor",
  "platform",
  "busway",
] as const;
export type RoadClass = (typeof ROAD_CLASSES)[number];
export const roadClassId = (name: RoadClass) => ROAD_CLASSES.indexOf(name);

export const BikeInfra = {
  NONE: 0,
  SHARED: 1,
  LANE: 2,
  PROTECTED: 3,
  /** Off-street path or greenway. */
  PATH: 4,
} as const;

export const SegmentFlag = {
  STEPS: 1,
  BRIDGE: 2,
  TUNNEL: 4,
  ELEVATOR: 8,
  LIT: 16,
} as const;

/** Driving zones used for congestion and parking allowances. */
export const Zone = {
  DEFAULT: 0,
  MANHATTAN_CORE: 1,
  MANHATTAN: 2,
} as const;

export interface GraphMeta {
  names: string[];
  bounds: Bounds;
  center: [number, number];
}

export interface Snap {
  segment: number;
  /** Graph nodes at either end of the segment and the along-segment distance to each. */
  nodeA: number;
  nodeB: number;
  distA: number;
  distB: number;
  /** Straight-line distance from the query point to the street. */
  offset: number;
  lon: number;
  lat: number;
}

export class StreetGraph {
  readonly nodeCount: number;
  readonly segmentCount: number;
  readonly nodeLon: Int32Array;
  readonly nodeLat: Int32Array;
  readonly nodeZone: Uint8Array;
  readonly edgeOffsets: Uint32Array;
  readonly edgeTarget: Uint32Array;
  readonly edgeSeg: Uint32Array;
  readonly edgeModes: Uint8Array;
  readonly segA: Uint32Array;
  readonly segB: Uint32Array;
  readonly segLength: Float32Array;
  readonly segClass: Uint8Array;
  readonly segBike: Uint8Array;
  readonly segFlags: Uint8Array;
  readonly segMaxSpeed: Uint8Array;
  readonly segName: Uint32Array;
  readonly geomOffsets: Uint32Array;
  readonly geomLon: Int32Array;
  readonly geomLat: Int32Array;
  /** Union of edge mode bits over both directions, per segment. */
  readonly segModes: Uint8Array;
  readonly names: string[];
  readonly bounds: Bounds;
  readonly ruler: LocalRuler;
  /** Mercator origin; node and shape positions below are relative to it to keep Float32 exact. */
  readonly originX: number;
  readonly originY: number;
  readonly nodeMx: Float32Array;
  readonly nodeMy: Float32Array;
  private segmentIndex: GridIndex | null = null;

  constructor(bundle: Bundle<GraphMeta>) {
    this.nodeLon = bundle.i32("nodeLon");
    this.nodeLat = bundle.i32("nodeLat");
    this.nodeZone = bundle.u8("nodeZone");
    this.segA = bundle.u32("segA");
    const segBRel = bundle.i32("segBRel");
    const forward = bundle.u8("segForward");
    const backward = bundle.u8("segBackward");
    this.segClass = bundle.u8("segClass");
    this.segBike = bundle.u8("segBike");
    this.segFlags = bundle.u8("segFlags");
    this.segMaxSpeed = bundle.u8("segMaxSpeed");
    this.segName = bundle.u32("segName");
    this.geomOffsets = bundle.u32("geomOffsets");
    this.geomLon = bundle.i32("geomLon");
    this.geomLat = bundle.i32("geomLat");
    this.nodeCount = this.nodeLon.length;
    this.segmentCount = this.segA.length;
    this.names = bundle.meta.names;
    this.bounds = bundle.meta.bounds;
    this.ruler = new LocalRuler(bundle.meta.center[1]);
    this.originX = mercatorX(this.bounds.west);
    this.originY = mercatorY(this.bounds.north);

    const S = this.segmentCount;
    this.segB = new Uint32Array(S);
    for (let s = 0; s < S; s++) this.segB[s] = this.segA[s] + segBRel[s];

    // The adjacency (CSR) and segment lengths are derived here rather than shipped,
    // which roughly halves the download.
    const degree = new Uint32Array(this.nodeCount + 1);
    for (let s = 0; s < S; s++) {
      if (forward[s]) degree[this.segA[s] + 1]++;
      if (backward[s]) degree[this.segB[s] + 1]++;
    }
    for (let n = 0; n < this.nodeCount; n++) degree[n + 1] += degree[n];
    const cursor = degree.slice(0, this.nodeCount);
    const edgeCount = degree[this.nodeCount];
    this.edgeOffsets = degree;
    this.edgeTarget = new Uint32Array(edgeCount);
    this.edgeSeg = new Uint32Array(edgeCount);
    this.edgeModes = new Uint8Array(edgeCount);
    this.segModes = new Uint8Array(S);
    for (let s = 0; s < S; s++) {
      if (forward[s]) {
        const e = cursor[this.segA[s]]++;
        this.edgeTarget[e] = this.segB[s];
        this.edgeSeg[e] = s;
        this.edgeModes[e] = forward[s];
      }
      if (backward[s]) {
        const e = cursor[this.segB[s]]++;
        this.edgeTarget[e] = this.segA[s];
        this.edgeSeg[e] = s;
        this.edgeModes[e] = backward[s];
      }
      this.segModes[s] = forward[s] | backward[s];
    }

    this.segLength = new Float32Array(S);
    const { kx, ky } = this.ruler;
    for (let s = 0; s < S; s++) {
      let previousLon = this.nodeLon[this.segA[s]];
      let previousLat = this.nodeLat[this.segA[s]];
      let length = 0;
      const step = (lon: number, lat: number) => {
        const dx = ((lon - previousLon) / E6) * kx;
        const dy = ((lat - previousLat) / E6) * ky;
        length += Math.sqrt(dx * dx + dy * dy);
        previousLon = lon;
        previousLat = lat;
      };
      for (let k = this.geomOffsets[s]; k < this.geomOffsets[s + 1]; k++) step(this.geomLon[k], this.geomLat[k]);
      step(this.nodeLon[this.segB[s]], this.nodeLat[this.segB[s]]);
      this.segLength[s] = length;
    }

    this.nodeMx = new Float32Array(this.nodeCount);
    this.nodeMy = new Float32Array(this.nodeCount);
    for (let i = 0; i < this.nodeCount; i++) {
      this.nodeMx[i] = mercatorX(this.nodeLon[i] / E6) - this.originX;
      this.nodeMy[i] = mercatorY(this.nodeLat[i] / E6) - this.originY;
    }
  }

  /** Calls `visit(lon, lat)` for every vertex of the segment polyline from A to B. */
  forEachPoint(segment: number, visit: (lon: number, lat: number) => void): void {
    const a = this.segA[segment];
    visit(this.nodeLon[a] / E6, this.nodeLat[a] / E6);
    for (let k = this.geomOffsets[segment]; k < this.geomOffsets[segment + 1]; k++) {
      visit(this.geomLon[k] / E6, this.geomLat[k] / E6);
    }
    const b = this.segB[segment];
    visit(this.nodeLon[b] / E6, this.nodeLat[b] / E6);
  }

  private buildSegmentIndex(): GridIndex {
    const boxes = new Float64Array(this.segmentCount * 4);
    for (let s = 0; s < this.segmentCount; s++) {
      let west = Infinity;
      let south = Infinity;
      let east = -Infinity;
      let north = -Infinity;
      this.forEachPoint(s, (lon, lat) => {
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      });
      boxes.set([west, south, east, north], s * 4);
    }
    // About 150 m cells at New York's latitude.
    return new GridIndex(boxes, this.bounds, 0.0018, 0.00135);
  }

  /**
   * Finds the nearest point on a street usable by any of `modeMask`, within `maxDistance`
   * meters. Returns null when the location is not near a usable street.
   */
  snap(lon: number, lat: number, modeMask: number, maxDistance = 250): Snap | null {
    this.segmentIndex ??= this.buildSegmentIndex();
    const dLon = maxDistance / this.ruler.kx;
    const dLat = maxDistance / this.ruler.ky;
    let best: Snap | null = null;
    this.segmentIndex.query(lon - dLon, lat - dLat, lon + dLon, lat + dLat, (s) => {
      if (!(this.segModes[s] & modeMask)) return;
      let previousLon = NaN;
      let previousLat = NaN;
      let along = 0;
      this.forEachPoint(s, (pLon, pLat) => {
        if (!Number.isNaN(previousLon)) {
          const piece = this.ruler.distance(previousLon, previousLat, pLon, pLat);
          const hit = this.ruler.projectOnSegment(lon, lat, previousLon, previousLat, pLon, pLat);
          if (hit.distance <= maxDistance && (!best || hit.distance < best.offset)) {
            const scale = this.segLength[s] / Math.max(1e-6, this.polylineLength(s));
            const distA = (along + hit.t * piece) * scale;
            best = {
              segment: s,
              nodeA: this.segA[s],
              nodeB: this.segB[s],
              distA,
              distB: Math.max(0, this.segLength[s] - distA),
              offset: hit.distance,
              lon: previousLon + (pLon - previousLon) * hit.t,
              lat: previousLat + (pLat - previousLat) * hit.t,
            };
          }
          along += piece;
        }
        previousLon = pLon;
        previousLat = pLat;
      });
    });
    return best;
  }

  polylineLength(segment: number): number {
    let total = 0;
    let previousLon = NaN;
    let previousLat = NaN;
    this.forEachPoint(segment, (lon, lat) => {
      if (!Number.isNaN(previousLon)) total += this.ruler.distance(previousLon, previousLat, lon, lat);
      previousLon = lon;
      previousLat = lat;
    });
    return total;
  }

  /** Directed edge index from `from` along `segment`, or -1. */
  edgeAlong(from: number, segment: number): number {
    for (let e = this.edgeOffsets[from]; e < this.edgeOffsets[from + 1]; e++) {
      if (this.edgeSeg[e] === segment) return e;
    }
    return -1;
  }

  /** Street names meeting at a node, most significant road classes first. */
  namesAt(node: number): string[] {
    const found: { name: string; rank: number }[] = [];
    for (let e = this.edgeOffsets[node]; e < this.edgeOffsets[node + 1]; e++) {
      const s = this.edgeSeg[e];
      const name = this.segName[s];
      if (!name) continue;
      const text = this.names[name];
      if (found.some((f) => f.name === text)) continue;
      const cls = this.segClass[s];
      found.push({ name: text, rank: cls === 0 ? 99 : cls });
    }
    return found.sort((a, b) => a.rank - b.rank).map((f) => f.name);
  }

  nodeLonLat(node: number): [number, number] {
    return [this.nodeLon[node] / E6, this.nodeLat[node] / E6];
  }
}

