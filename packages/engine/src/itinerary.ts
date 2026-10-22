import { E6 } from "./geo.ts";
import type { StreetGraph } from "./graph.ts";
import { CAR_START_MINUTES, PARKING_MINUTES, BIKE_OVERHEAD_SECONDS } from "./modes.ts";
import { INF_TIME, ParentKind } from "./raptor.ts";
import type { JourneyState } from "./router.ts";
import { NO_PRED, PRED_ORIGIN, PRED_STOP_BASE } from "./street-search.ts";
import type { StopTable } from "./transit.ts";

export type LegKind = "walk" | "bike" | "drive" | "park" | "wait" | "ride" | "transfer" | "station";

export interface Leg {
  kind: LegKind;
  seconds: number;
  meters?: number;
  /** Main streets along a street leg, in travel order. */
  streets?: string[];
  route?: number;
  from?: string;
  to?: string;
  /** Absolute seconds since service-day midnight. */
  departure?: number;
  arrival?: number;
  stops?: number;
  headsign?: string;
  /** [lon, lat] line drawn for this leg on the map. */
  path: [number, number][];
}

export interface Journey {
  seconds: number;
  legs: Leg[];
}

function edgeSource(graph: StreetGraph, edge: number): number {
  let lo = 0;
  let hi = graph.nodeCount;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (graph.edgeOffsets[mid + 1] <= edge) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface StreetTrace {
  /** The predecessor code that ended the trace (origin or transit stop seed). */
  seed: number;
  startNode: number;
  meters: number;
  streets: string[];
  path: [number, number][];
}

/** Follows predecessor edges from `node` back to the seed that started the search. */
function traceStreets(graph: StreetGraph, pred: Int32Array, node: number): StreetTrace | null {
  const path: [number, number][] = [graph.nodeLonLat(node)];
  const streets: string[] = [];
  let meters = 0;
  let current = node;
  for (let guard = 0; guard < 200000; guard++) {
    const p = pred[current];
    if (p === NO_PRED) return null;
    if (p < 0) {
      path.reverse();
      streets.reverse();
      return { seed: p, startNode: current, meters, streets, path };
    }
    const segment = graph.edgeSeg[p];
    const from = edgeSource(graph, p);
    const points: [number, number][] = [];
    graph.forEachPoint(segment, (lon, lat) => points.push([lon, lat]));
    if (graph.segA[segment] !== from) points.reverse();
    // `points` runs from `from` to `current`; we're walking backward.
    for (let k = points.length - 2; k >= 0; k--) path.push(points[k]);
    meters += graph.segLength[segment];
    const name = graph.segName[segment];
    if (name) {
      const text = graph.names[name];
      if (streets[streets.length - 1] !== text) streets.push(text);
    }
    current = from;
  }
  return null;
}

function stopPoint(stops: StopTable, stop: number): [number, number] {
  return [stops.lon[stop] / E6, stops.lat[stop] / E6];
}

/** Reconstructs the fastest way to reach `node` from the stored search state. */
export function journeyTo(
  graph: StreetGraph,
  stops: StopTable | null,
  state: JourneyState,
  node: number,
): Journey | null {
  const total = state.seconds[node];
  if (!Number.isFinite(total)) return null;
  const { request } = state;
  const originPoint: [number, number] = [state.origin.lon, state.origin.lat];

  if (request.mode === "bike" || request.mode === "car") {
    const viaWalk = state.walkWins?.[node] === 1;
    const trace = traceStreets(graph, viaWalk ? state.walkPred! : state.pred, node);
    if (!trace) return null;
    trace.path.unshift(originPoint);
    if (viaWalk) {
      return {
        seconds: total,
        legs: [{ kind: "walk", seconds: total, meters: trace.meters, streets: trace.streets, path: trace.path }],
      };
    }
    if (request.mode === "bike") {
      return {
        seconds: total,
        legs: [
          {
            kind: "bike",
            seconds: total - BIKE_OVERHEAD_SECONDS,
            meters: trace.meters,
            streets: trace.streets,
            path: trace.path,
          },
          { kind: "park", seconds: BIKE_OVERHEAD_SECONDS, path: [] },
        ],
      };
    }
    const parking = PARKING_MINUTES[graph.nodeZone[node]] * 60;
    const start = CAR_START_MINUTES * 60;
    return {
      seconds: total,
      legs: [
        { kind: "walk", seconds: start, path: [] },
        {
          kind: "drive",
          seconds: total - parking - start,
          meters: trace.meters,
          streets: trace.streets,
          path: trace.path,
        },
        { kind: "park", seconds: parking, path: [] },
      ],
    };
  }

  const egress = traceStreets(graph, state.pred, node);
  if (!egress) return null;
  if (egress.seed === PRED_ORIGIN || !state.transit || !stops) {
    egress.path.unshift(originPoint);
    return {
      seconds: total,
      legs: [{ kind: "walk", seconds: total, meters: egress.meters, streets: egress.streets, path: egress.path }],
    };
  }

  const { timetable, raptor, accessPred, accessSeconds } = state.transit;
  const departure = request.departure;
  const S = raptor.stopCount;
  let stop = PRED_STOP_BASE - egress.seed;
  const legs: Leg[] = [];
  const atStop = raptor.best[stop];
  egress.path.unshift(stopPoint(stops, stop));
  legs.push({
    kind: "walk",
    seconds: total - (atStop - departure) - stops.accessSeconds[stop],
    meters: egress.meters,
    streets: egress.streets,
    to: undefined,
    path: egress.path,
  });
  if (stops.accessSeconds[stop] > 0) legs.push({ kind: "station", seconds: stops.accessSeconds[stop], path: [] });

  let round = raptor.bestRound[stop];
  for (let guard = 0; guard < 64; guard++) {
    const index = round * S + stop;
    const kind = raptor.parentKind[index];
    if (kind === ParentKind.RIDE) {
      const trip = raptor.parentRef[index];
      const pattern = timetable.tripPattern[trip];
      const board = raptor.parentBoard[index];
      const alight = raptor.parentAlight[index];
      const boardStop = timetable.stopAt(pattern, board);
      const leave = timetable.departure(trip, board);
      const arrive = timetable.arrival(trip, alight);
      const path: [number, number][] = [];
      for (let i = board; i <= alight; i++) path.push(stopPoint(stops, timetable.stopAt(pattern, i)));
      legs.push({
        kind: "ride",
        seconds: arrive - leave,
        route: timetable.patternRoute[pattern],
        from: stops.stopName(boardStop),
        to: stops.stopName(stop),
        departure: leave,
        arrival: arrive,
        stops: alight - board,
        headsign: timetable.names[timetable.patternHeadsign[pattern]],
        path,
      });
      const ready = raptor.arrival[(round - 1) * S + boardStop];
      if (ready !== INF_TIME && leave > ready) legs.push({ kind: "wait", seconds: leave - ready, from: stops.stopName(boardStop), path: [] });
      stop = boardStop;
      round -= 1;
    } else if (kind === ParentKind.TRANSFER) {
      const from = raptor.parentRef[index];
      legs.push({
        kind: "transfer",
        seconds: raptor.arrival[index] - raptor.arrival[round * S + from],
        from: stops.stopName(from),
        to: stops.stopName(stop),
        path: [stopPoint(stops, from), stopPoint(stops, stop)],
      });
      stop = from;
    } else if (kind === ParentKind.ACCESS) {
      if (stops.accessSeconds[stop] > 0) legs.push({ kind: "station", seconds: stops.accessSeconds[stop], path: [] });
      const viaA = accessSeconds[stops.linkA[stop]] + stops.linkDistA[stop] / request.options.walkSpeed;
      const viaB =
        stops.linkB[stop] === 0xffffffff
          ? Infinity
          : accessSeconds[stops.linkB[stop]] + stops.linkDistB[stop] / request.options.walkSpeed;
      const linkNode = viaA <= viaB ? stops.linkA[stop] : stops.linkB[stop];
      const access = traceStreets(graph, accessPred, linkNode);
      const path = access ? access.path : [];
      path.unshift(originPoint);
      path.push(stopPoint(stops, stop));
      legs.push({
        kind: "walk",
        seconds: Math.min(viaA, viaB),
        meters: access?.meters,
        streets: access?.streets,
        to: stops.stopName(stop),
        path,
      });
      break;
    } else {
      return null;
    }
  }
  legs.reverse();
  return { seconds: total, legs: mergeTransfers(legs) };
}

function mergeTransfers(legs: Leg[]): Leg[] {
  return legs.filter((leg) => leg.seconds > 0 || leg.kind === "ride");
}
