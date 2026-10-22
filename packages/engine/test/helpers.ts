import { Bundle, StopTable, StreetGraph, Timetable, encodeBundle, type GraphMeta, type StopsMeta, type TimetableMeta } from "../src/index.ts";
import { buildStreetGraph, type GraphWay } from "../../pipeline/src/graph/build.ts";
import { interpretWay } from "../../pipeline/src/osm/tags.ts";

export const ORIGIN_LON = -73.99;
export const ORIGIN_LAT = 40.73;
/** Degrees per meter near the test origin. */
export const DEG_LAT = 1 / 111_000;
export const DEG_LON = 1 / 84_300;

export interface TestWay {
  /** Node ids into `points`. */
  nodes: number[];
  tags: Record<string, string>;
}

/** Builds a street graph through the real pipeline builder from points given in meters. */
export function buildGraph(points: [number, number][], ways: TestWay[]): StreetGraph {
  const lon = Float64Array.from(points.map(([x]) => ORIGIN_LON + x * DEG_LON));
  const lat = Float64Array.from(points.map(([, y]) => ORIGIN_LAT + y * DEG_LAT));
  const graphWays: GraphWay[] = ways.map((w) => {
    const attrs = interpretWay(w.tags);
    if (!attrs) throw new Error(`Unusable test way ${JSON.stringify(w.tags)}`);
    return { refs: Int32Array.from(w.nodes), attrs };
  });
  const output = buildStreetGraph({
    ways: graphWays,
    lon,
    lat,
    inside: () => true,
    zoneOf: () => 0,
    minComponentNodes: 1,
    center: [ORIGIN_LON, ORIGIN_LAT],
  });
  const bytes = encodeBundle(output.meta, output.sections);
  return new StreetGraph(new Bundle<GraphMeta>(bytes.slice().buffer));
}

/** An n×n grid of residential streets `spacing` meters apart; node id = row * n + col. */
export function gridGraph(n: number, spacing: number, tags: Record<string, string> = { highway: "residential" }) {
  const points: [number, number][] = [];
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) points.push([col * spacing, row * spacing]);
  const ways: TestWay[] = [];
  for (let row = 0; row < n; row++) ways.push({ nodes: Array.from({ length: n }, (_, c) => row * n + c), tags });
  for (let col = 0; col < n; col++) ways.push({ nodes: Array.from({ length: n }, (_, r) => r * n + col), tags });
  return { graph: buildGraph(points, ways), points };
}

export const lonOf = (x: number) => ORIGIN_LON + x * DEG_LON;
export const latOf = (y: number) => ORIGIN_LAT + y * DEG_LAT;

export interface TestTrip {
  stops: number[];
  /** Departure (and arrival) seconds at each stop. */
  times: number[];
}

/**
 * Builds a timetable the way the pipeline does (patterns of FIFO trips sharing a stop
 * sequence), for stops that are not linked to any street.
 */
export function buildTransit(stopCount: number, routes: TestTrip[][], transfers: [number, number, number][] = []) {
  const transferOffsets = new Uint32Array(stopCount + 1);
  const sorted = [...transfers].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [from] of sorted) transferOffsets[from + 1]++;
  for (let s = 0; s < stopCount; s++) transferOffsets[s + 1] += transferOffsets[s];
  const stopsMeta: StopsMeta = {
    names: Array.from({ length: stopCount }, (_, i) => `Stop ${i}`),
    routes: routes.map((_, i) => ({ id: `r${i}`, shortName: `R${i}`, longName: "", type: 3, color: "#000000", textColor: "#FFFFFF", agency: "Test" })),
    stations: [],
  };
  const stops = new StopTable(
    new Bundle<StopsMeta>(
      encodeBundle(stopsMeta, {
        stopLon: { data: new Int32Array(stopCount) },
        stopLat: { data: new Int32Array(stopCount) },
        stopName: { data: Uint32Array.from({ length: stopCount }, (_, i) => i) },
        stopStation: { data: new Uint32Array(stopCount) },
        linkA: { data: new Uint32Array(stopCount).fill(0xffffffff) },
        linkB: { data: new Uint32Array(stopCount).fill(0xffffffff) },
        linkDistA: { data: new Float32Array(stopCount) },
        linkDistB: { data: new Float32Array(stopCount) },
        accessSeconds: { data: new Uint16Array(stopCount) },
        stepFree: { data: new Uint8Array(stopCount).fill(1) },
        transferOffsets: { data: transferOffsets },
        transferTarget: { data: Uint32Array.from(sorted.map((t) => t[1])) },
        transferSeconds: { data: Uint16Array.from(sorted.map((t) => t[2])) },
      }).slice().buffer,
    ),
  );

  const patternRoute: number[] = [];
  const patternStopOffsets = [0];
  const patternStops: number[] = [];
  const patternTripOffsets = [0];
  const tripStart: number[] = [];
  const tripProfile: number[] = [];
  const profileOffsets = [0];
  const profileTimes: number[] = [];
  routes.forEach((trips, route) => {
    // Split each route into FIFO lanes exactly as the pipeline does.
    const lanes: TestTrip[][] = [];
    for (const trip of [...trips].sort((a, b) => a.times[0] - b.times[0])) {
      const lane = lanes.find((l) => l[l.length - 1].times.every((t, i) => trip.times[i] >= t));
      if (lane) lane.push(trip);
      else lanes.push([trip]);
    }
    for (const lane of lanes) {
      patternRoute.push(route);
      patternStops.push(...lane[0].stops);
      patternStopOffsets.push(patternStops.length);
      for (const trip of lane) {
        tripStart.push(trip.times[0]);
        tripProfile.push(profileOffsets.length - 1);
        profileTimes.push(...trip.times.map((t) => t - trip.times[0]));
        profileOffsets.push(profileTimes.length);
      }
      patternTripOffsets.push(tripStart.length);
    }
  });
  const meta: TimetableMeta = { day: "weekday", date: "2026-10-27", names: [""] };
  const timetable = new Timetable(
    new Bundle<TimetableMeta>(
      encodeBundle(meta, {
        patternRoute: { data: Uint32Array.from(patternRoute) },
        patternHeadsign: { data: new Uint32Array(patternRoute.length) },
        patternStopOffsets: { data: Uint32Array.from(patternStopOffsets) },
        patternStops: { data: Uint32Array.from(patternStops) },
        patternStopFlags: { data: new Uint8Array(patternStops.length) },
        patternTripOffsets: { data: Uint32Array.from(patternTripOffsets) },
        tripStart: { data: Int32Array.from(tripStart) },
        tripProfile: { data: Uint32Array.from(tripProfile) },
        profileOffsets: { data: Uint32Array.from(profileOffsets) },
        profileArrival: { data: Uint16Array.from(profileTimes) },
        profileDeparture: { data: Uint16Array.from(profileTimes) },
      }).slice().buffer,
    ),
    stopCount,
  );
  return { stops, timetable };
}
