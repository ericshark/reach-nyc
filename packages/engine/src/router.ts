import { E6 } from "./geo.ts";
import { EdgeMode, type Snap, type StreetGraph } from "./graph.ts";
import {
  BIKE_OVERHEAD_SECONDS,
  CAR_START_MINUTES,
  PARKING_MINUTES,
  bikeCosts,
  carCosts,
  drivingPeriod,
  walkCosts,
  type DayProfile,
  type SegmentCosts,
  type TravelMode,
  type TravelOptions,
} from "./modes.ts";
import { Raptor, INF_TIME, type AccessStop, type RaptorSnapshot } from "./raptor.ts";
import type { CoverageMask } from "./raster.ts";
import { PRED_HANDOFF, PRED_ORIGIN, PRED_STOP_BASE, StreetSearch, type Seed } from "./street-search.ts";
import { UNLINKED, type StopTable, type Timetable } from "./transit.ts";

export interface FieldRequest {
  lon: number;
  lat: number;
  mode: TravelMode;
  day: DayProfile;
  /** Seconds since midnight of the service day. */
  departure: number;
  maxMinutes: number;
  options: TravelOptions;
}

/** Everything needed to explain how a point was reached. */
export interface JourneyState {
  request: FieldRequest;
  origin: Snap;
  /** Final seconds after departure per street node. */
  seconds: Float32Array;
  /** Predecessors of the final (walking) search; seeds are origin, handoff or stop codes. */
  pred: Int32Array;
  /** Bike and car: the vehicle search, before parking and walking the last stretch. */
  vehicle?: { seconds: Float32Array; pred: Int32Array };
  transit?: {
    timetable: Timetable;
    raptor: RaptorSnapshot;
    accessSeconds: Float32Array;
    accessPred: Int32Array;
  };
}

export interface FieldResult {
  state: JourneyState;
  /** Speed used along each segment when drawing the field. */
  segmentSpeed: Float32Array;
}

export type FieldFailure = { error: "outside-coverage" | "no-street" | "no-transit" };

export class Router {
  readonly graph: StreetGraph;
  readonly stops: StopTable | null;
  readonly mask: CoverageMask | null;
  private readonly timetables = new Map<DayProfile, Timetable>();
  private readonly raptors = new Map<string, Raptor>();
  private readonly search: StreetSearch;
  private readonly secondary: StreetSearch;
  private readonly costCache = new Map<string, SegmentCosts>();

  constructor(graph: StreetGraph, stops: StopTable | null, mask: CoverageMask | null) {
    this.graph = graph;
    this.stops = stops;
    this.mask = mask;
    this.search = new StreetSearch(graph);
    this.secondary = new StreetSearch(graph);
  }

  addTimetable(timetable: Timetable): void {
    this.timetables.set(timetable.day, timetable);
  }

  hasTimetable(day: DayProfile): boolean {
    return this.timetables.has(day);
  }

  costs(mode: "walk" | "bike" | "car", request: FieldRequest): SegmentCosts {
    const { options } = request;
    const key =
      mode === "walk"
        ? `walk:${options.walkSpeed}:${options.stepFree}`
        : mode === "bike"
          ? `bike:${options.bikeProfile}:${options.stepFree}`
          : `car:${request.day}:${drivingPeriod(request.departure)}`;
    let costs = this.costCache.get(key);
    if (!costs) {
      costs =
        mode === "walk"
          ? walkCosts(this.graph, options)
          : mode === "bike"
            ? bikeCosts(this.graph, options)
            : carCosts(this.graph, request.day, request.departure);
      this.costCache.set(key, costs);
    }
    return costs;
  }

  /** Snap the origin to the street network; fails outside coverage or far from any street. */
  locate(lon: number, lat: number, modeMask = EdgeMode.WALK): Snap | FieldFailure {
    if (this.mask && !this.mask.coversLonLat(lon, lat)) {
      // Piers, bridges and shoreline paths are often just outside the land mask.
      const nearby = this.graph.snap(lon, lat, modeMask, 60);
      if (!nearby) return { error: "outside-coverage" };
      return nearby;
    }
    return this.graph.snap(lon, lat, modeMask, 400) ?? { error: "no-street" };
  }

  /** Seeds at both ends of the snapped segment, honoring one-way rules for the mode. */
  private seedsFor(snap: Snap, costs: SegmentCosts, extraSeconds = 0): Seed[] {
    const seeds: Seed[] = [];
    const length = Math.max(1, this.graph.segLength[snap.segment]);
    const consider = (from: number, to: number, distance: number) => {
      const edge = this.graph.edgeAlong(from, snap.segment);
      if (edge < 0) return;
      const modes = this.graph.edgeModes[edge];
      let time: number;
      let cost: number;
      if (modes & costs.bit) {
        time = costs.time[snap.segment];
        cost = costs.cost[snap.segment];
      } else if (modes & costs.pushBit && costs.pushTime && costs.pushCost) {
        time = costs.pushTime[snap.segment];
        cost = costs.pushCost[snap.segment];
      } else return;
      if (!Number.isFinite(time)) return;
      const fraction = distance / length;
      seeds.push({
        node: to,
        time: extraSeconds + time * fraction,
        cost: extraSeconds + cost * fraction,
        pred: PRED_ORIGIN,
      });
    };
    // Travelling from the snapped point toward B uses the A→B edge, and vice versa.
    consider(snap.nodeA, snap.nodeB, snap.distB);
    consider(snap.nodeB, snap.nodeA, snap.distA);
    if (snap.distA < 0.5) seeds.push({ node: snap.nodeA, time: extraSeconds, pred: PRED_ORIGIN });
    if (snap.distB < 0.5) seeds.push({ node: snap.nodeB, time: extraSeconds, pred: PRED_ORIGIN });
    return seeds;
  }

  computeField(request: FieldRequest): FieldResult | FieldFailure {
    const located = this.locate(request.lon, request.lat, EdgeMode.WALK);
    if ("error" in located) return located;
    const origin = located;
    const maxSeconds = request.maxMinutes * 60;
    const walk = this.costs("walk", request);
    const offWalk = origin.offset / request.options.walkSpeed;

    if (request.mode === "walk") {
      this.search.run(this.seedsFor(origin, walk, offWalk), walk, maxSeconds);
      return {
        state: {
          request,
          origin,
          seconds: this.search.time.slice(),
          pred: this.search.pred.slice(),
        },
        segmentSpeed: walk.drawSpeed,
      };
    }

    if (request.mode === "bike" || request.mode === "car") {
      const costs = this.costs(request.mode, request);
      const modeMask = request.mode === "bike" ? EdgeMode.BIKE | EdgeMode.BIKE_PUSH : EdgeMode.CAR;
      const start = this.graph.snap(request.lon, request.lat, modeMask, 600);
      if (!start) return { error: "no-street" };
      const overhead = request.mode === "bike" ? BIKE_OVERHEAD_SECONDS / 2 : CAR_START_MINUTES * 60;
      const startWalk = start.offset / request.options.walkSpeed;
      this.secondary.run(this.seedsFor(start, costs, overhead + startWalk), costs, maxSeconds);
      const vehicleSeconds = this.secondary.time.slice();
      const vehiclePred = this.secondary.pred.slice();

      const park = (n: number) =>
        request.mode === "bike" ? BIKE_OVERHEAD_SECONDS / 2 : PARKING_MINUTES[this.graph.nodeZone[n]] * 60;
      const seeds: Seed[] = this.seedsFor(origin, walk, offWalk);
      if (request.mode === "car") {
        // Drivers park and walk the last stretch to sidewalks, plazas and paths. Walking
        // only needs to start where the road network meets pedestrian-only ways; every
        // other node keeps its drive-and-park time below.
        const { edgeOffsets, edgeModes } = this.graph;
        for (let n = 0; n < vehicleSeconds.length; n++) {
          const t = vehicleSeconds[n];
          if (t === Infinity || t + park(n) > maxSeconds) continue;
          let boundary = false;
          for (let e = edgeOffsets[n]; e < edgeOffsets[n + 1] && !boundary; e++) {
            boundary = (edgeModes[e] & EdgeMode.WALK) !== 0 && (edgeModes[e] & EdgeMode.CAR) === 0;
          }
          if (boundary) seeds.push({ node: n, time: t + park(n), pred: PRED_HANDOFF });
        }
      }
      // Cyclists can push through pedestrian space, so walking only matters near the start.
      this.search.run(seeds, walk, request.mode === "car" ? maxSeconds : Math.min(maxSeconds, 600));
      const seconds = this.search.time.slice();
      const pred = this.search.pred.slice();
      for (let n = 0; n < seconds.length; n++) {
        const t = vehicleSeconds[n];
        if (t === Infinity) continue;
        const arrive = t + park(n);
        if (arrive < seconds[n] && arrive <= maxSeconds) {
          seconds[n] = arrive;
          pred[n] = PRED_HANDOFF;
        }
      }
      return {
        state: { request, origin, seconds, pred, vehicle: { seconds: vehicleSeconds, pred: vehiclePred } },
        segmentSpeed: costs.drawSpeed,
      };
    }

    return this.transitField(request, origin, walk, offWalk, maxSeconds);
  }

  private raptorFor(timetable: Timetable, maxRides: number): Raptor {
    const key = `${timetable.day}:${maxRides}`;
    let raptor = this.raptors.get(key);
    if (!raptor && this.stops) {
      raptor = new Raptor(this.stops, timetable, maxRides);
      this.raptors.set(key, raptor);
    }
    return raptor!;
  }

  private transitField(
    request: FieldRequest,
    origin: Snap,
    walk: SegmentCosts,
    offWalk: number,
    maxSeconds: number,
  ): FieldResult | FieldFailure {
    const stops = this.stops;
    const timetable = this.timetables.get(request.day);
    if (!stops || !timetable) return { error: "no-transit" };
    const { walkSpeed, maxAccessWalk, stepFree } = request.options;

    // Access: walk from the origin to nearby stops.
    const originSeeds = this.seedsFor(origin, walk, offWalk);
    this.secondary.run(originSeeds, walk, Math.min(maxAccessWalk, maxSeconds));
    const accessSeconds = this.secondary.time.slice();
    const accessPred = this.secondary.pred.slice();
    const access: AccessStop[] = [];
    for (let s = 0; s < stops.count; s++) {
      if (stops.linkA[s] === UNLINKED) continue;
      if (stepFree && !stops.stepFree[s]) continue;
      const walkA = accessSeconds[stops.linkA[s]] + stops.linkDistA[s] / walkSpeed;
      const walkB =
        stops.linkB[s] === UNLINKED ? Infinity : accessSeconds[stops.linkB[s]] + stops.linkDistB[s] / walkSpeed;
      const reach = Math.min(walkA, walkB);
      if (reach > maxAccessWalk) continue;
      access.push({
        stop: s,
        arrival: Math.ceil(request.departure + reach + stops.accessSeconds[s]),
      });
    }

    const raptor = this.raptorFor(timetable, request.options.maxRides);
    raptor.run(access, request.departure + maxSeconds);

    // Egress: walk from every reached stop (and directly from the origin).
    const seeds: Seed[] = [...originSeeds];
    for (let s = 0; s < stops.count; s++) {
      const arrival = raptor.best[s];
      if (arrival === INF_TIME || raptor.bestRound[s] === 0) continue;
      if (stops.linkA[s] === UNLINKED) continue;
      if (stepFree && !stops.stepFree[s]) continue;
      const atStreet = arrival - request.departure + stops.accessSeconds[s];
      seeds.push({ node: stops.linkA[s], time: atStreet + stops.linkDistA[s] / walkSpeed, pred: PRED_STOP_BASE - s });
      if (stops.linkB[s] !== UNLINKED) {
        seeds.push({ node: stops.linkB[s], time: atStreet + stops.linkDistB[s] / walkSpeed, pred: PRED_STOP_BASE - s });
      }
    }
    this.search.run(seeds, walk, maxSeconds);
    return {
      state: {
        request,
        origin,
        seconds: this.search.time.slice(),
        pred: this.search.pred.slice(),
        transit: { timetable, raptor: raptor.snapshot(), accessSeconds, accessPred },
      },
      segmentSpeed: walk.drawSpeed,
    };
  }

  /**
   * Transit times are sensitive to the exact minute you leave. "Typical" repeats the search
   * for departures spread over a window and keeps the median for every location.
   */
  transitDistribution(request: FieldRequest, departures: number[]): { median: Float32Array; best: Float32Array } | FieldFailure {
    const runs: Float32Array[] = [];
    for (const departure of departures) {
      const result = this.computeField({ ...request, departure });
      if ("error" in result) return result;
      runs.push(result.state.seconds);
    }
    const n = this.graph.nodeCount;
    const median = new Float32Array(n);
    const best = new Float32Array(n);
    const values = new Float64Array(runs.length);
    const middle = Math.floor(runs.length / 2);
    for (let i = 0; i < n; i++) {
      for (let r = 0; r < runs.length; r++) values[r] = runs[r][i];
      values.sort();
      best[i] = values[0];
      median[i] = values[middle];
    }
    return { median, best };
  }
}

export function lonLatOfNode(graph: StreetGraph, node: number): [number, number] {
  return [graph.nodeLon[node] / E6, graph.nodeLat[node] / E6];
}
