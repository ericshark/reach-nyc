import { BikeInfra, EdgeMode, ROAD_CLASSES, SegmentFlag, Zone, type StreetGraph } from "./graph.ts";

export type TravelMode = "walk" | "bike" | "transit" | "car";
export type DayProfile = "weekday" | "saturday" | "sunday";
export type BikeProfile = "fast" | "comfortable";

export interface TravelOptions {
  /** Walking speed in meters per second. */
  walkSpeed: number;
  bikeProfile: BikeProfile;
  /** Avoid stairs and use only step-free stations. */
  stepFree: boolean;
  /** Longest walk to or from transit, in seconds. */
  maxAccessWalk: number;
  /** Maximum transit vehicles per journey. */
  maxRides: number;
}

export const DEFAULT_OPTIONS: TravelOptions = {
  walkSpeed: 1.3,
  bikeProfile: "comfortable",
  stepFree: false,
  maxAccessWalk: 20 * 60,
  maxRides: 5,
};

/** Time to unlock, start and park a bike. */
export const BIKE_OVERHEAD_SECONDS = 60;
/** Walking a bike through pedestrian-only space. */
const BIKE_PUSH_SPEED = 1.2;
const STEPS_SLOWDOWN = 1.6;

const cls = (name: (typeof ROAD_CLASSES)[number]) => ROAD_CLASSES.indexOf(name);
const ARTERIALS = new Set([
  cls("trunk"),
  cls("trunk_link"),
  cls("primary"),
  cls("primary_link"),
  cls("secondary"),
  cls("secondary_link"),
]);
const COLLECTORS = new Set([cls("tertiary"), cls("tertiary_link")]);
const HIGHWAYS = new Set([cls("motorway"), cls("motorway_link")]);
const TRUNKS = new Set([cls("trunk"), cls("trunk_link")]);
const SERVICE = new Set([cls("service"), cls("living_street")]);

/**
 * Typical driving speeds in km/h by time-of-day period. These are documented estimates,
 * not measurements: New York City publishes no free historical speed profile for every
 * street. NYC DOT has reported Manhattan core averages near 7 mph (11 km/h).
 * Order: highway, trunk, arterial, local street, service road.
 */
const DRIVING_PERIODS: { until: number; weekday: number[]; weekend: number[] }[] = [
  { until: 6, weekday: [80, 65, 38, 32, 15], weekend: [80, 65, 38, 32, 15] },
  { until: 7, weekday: [60, 50, 28, 26, 12], weekend: [75, 60, 34, 30, 14] },
  { until: 10, weekday: [35, 30, 18, 18, 10], weekend: [65, 55, 28, 26, 12] },
  { until: 15, weekday: [50, 40, 20, 20, 10], weekend: [50, 42, 21, 21, 10] },
  { until: 19, weekday: [32, 28, 16, 17, 10], weekend: [45, 38, 20, 20, 10] },
  { until: 22, weekday: [60, 50, 26, 24, 12], weekend: [55, 45, 24, 23, 12] },
  { until: 24, weekday: [75, 60, 34, 30, 14], weekend: [70, 58, 30, 28, 13] },
];

/** Congestion multipliers for surface streets by zone (Zone.* index). */
const ZONE_FACTOR = [1, 0.55, 0.8];

/** Minutes to park and walk to the door, by destination zone; plus getting to the car. */
export const PARKING_MINUTES = [3, 10, 6];
export const CAR_START_MINUTES = 2;

export function drivingPeriod(departure: number) {
  const hour = (((departure / 3600) % 24) + 24) % 24;
  return DRIVING_PERIODS.findIndex((p) => hour < p.until);
}

export interface SegmentCosts {
  /** Directed-edge mode bits that allow normal travel. */
  bit: number;
  /** Optional slower fallback bit (pushing a bike). */
  pushBit: number;
  /** Seconds to traverse each segment, or Infinity. */
  time: Float32Array;
  /** Generalized cost used for route choice (the same array as `time` when identical). */
  cost: Float32Array;
  /** Fallback traversal when only `pushBit` is allowed. */
  pushTime: Float32Array | null;
  pushCost: Float32Array | null;
  /** Speed used to interpolate along each segment when drawing, meters per second. */
  drawSpeed: Float32Array;
}

export function walkCosts(graph: StreetGraph, options: TravelOptions): SegmentCosts {
  const n = graph.segmentCount;
  const time = new Float32Array(n);
  const drawSpeed = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    const steps = graph.segFlags[s] & SegmentFlag.STEPS;
    if (steps && options.stepFree) {
      time[s] = Infinity;
      drawSpeed[s] = options.walkSpeed;
      continue;
    }
    const slowdown = steps ? STEPS_SLOWDOWN : 1;
    time[s] = (graph.segLength[s] / options.walkSpeed) * slowdown;
    drawSpeed[s] = options.walkSpeed / slowdown;
  }
  return {
    bit: EdgeMode.WALK,
    pushBit: 0,
    time,
    cost: time,
    pushTime: null,
    pushCost: null,
    drawSpeed,
  };
}

/**
 * Cycling. "Comfortable" keeps the real travel time but adds a stress penalty to busy
 * streets without bike infrastructure, approximating Level of Traffic Stress, so routes
 * prefer greenways and protected lanes the way many riders do.
 */
export function bikeCosts(graph: StreetGraph, options: TravelOptions): SegmentCosts {
  const n = graph.segmentCount;
  const comfortable = options.bikeProfile === "comfortable";
  const speed = comfortable ? 4.2 : 4.7;
  const time = new Float32Array(n);
  const cost = comfortable ? new Float32Array(n) : time;
  const pushTime = new Float32Array(n);
  const pushCost = new Float32Array(n);
  const drawSpeed = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    const length = graph.segLength[s];
    const steps = graph.segFlags[s] & SegmentFlag.STEPS;
    const roadClass = graph.segClass[s];
    const infra = graph.segBike[s];
    let ride = speed;
    if (infra === BikeInfra.PATH || infra === BikeInfra.PROTECTED) ride = speed * 1.03;
    if (SERVICE.has(roadClass)) ride = Math.min(ride, 3.5);
    time[s] = length / ride;
    drawSpeed[s] = ride;
    if (comfortable) {
      let stress = 1;
      if (infra === BikeInfra.NONE || infra === BikeInfra.SHARED) {
        if (ARTERIALS.has(roadClass)) stress = TRUNKS.has(roadClass) ? 3 : 2.2;
        else if (COLLECTORS.has(roadClass)) stress = 1.4;
      } else if (infra === BikeInfra.LANE && ARTERIALS.has(roadClass)) stress = 1.25;
      else if (infra === BikeInfra.PROTECTED || infra === BikeInfra.PATH) stress = 0.92;
      cost[s] = time[s] * stress;
    }
    if (steps && options.stepFree) {
      pushTime[s] = Infinity;
      pushCost[s] = Infinity;
    } else {
      pushTime[s] = (length / BIKE_PUSH_SPEED) * (steps ? 2.5 : 1);
      pushCost[s] = pushTime[s] * 1.5;
    }
  }
  return {
    bit: EdgeMode.BIKE,
    pushBit: EdgeMode.BIKE_PUSH,
    time,
    cost,
    pushTime,
    pushCost,
    drawSpeed,
  };
}

export function carCosts(
  graph: StreetGraph,
  day: DayProfile,
  departure: number,
): SegmentCosts {
  const n = graph.segmentCount;
  const period = DRIVING_PERIODS[drivingPeriod(departure)];
  const speeds = day === "weekday" ? period.weekday : period.weekend;
  const time = new Float32Array(n);
  const drawSpeed = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    const roadClass = graph.segClass[s];
    let kmh: number;
    if (HIGHWAYS.has(roadClass)) kmh = speeds[0];
    else if (TRUNKS.has(roadClass)) kmh = speeds[1];
    else if (ARTERIALS.has(roadClass)) kmh = speeds[2];
    else if (SERVICE.has(roadClass)) kmh = speeds[4];
    else kmh = speeds[3];
    if (!HIGHWAYS.has(roadClass)) {
      const zone = Math.max(graph.nodeZone[graph.segA[s]], graph.nodeZone[graph.segB[s]]);
      kmh *= ZONE_FACTOR[zone] ?? 1;
    }
    const limit = graph.segMaxSpeed[s];
    if (limit > 0) kmh = Math.min(kmh, limit);
    const metersPerSecond = kmh / 3.6;
    time[s] = graph.segLength[s] / metersPerSecond;
    drawSpeed[s] = metersPerSecond;
  }
  return {
    bit: EdgeMode.CAR,
    pushBit: 0,
    time,
    cost: time,
    pushTime: null,
    pushCost: null,
    drawSpeed,
  };
}

export const ZONE_NAMES: Record<number, string> = {
  [Zone.DEFAULT]: "outside Manhattan",
  [Zone.MANHATTAN_CORE]: "Manhattan below 60th St",
  [Zone.MANHATTAN]: "Manhattan above 60th St",
};
