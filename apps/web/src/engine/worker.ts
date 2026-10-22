import * as Comlink from "comlink";
import {
  Bundle,
  CoverageMask,
  DEFAULT_OPTIONS,
  EdgeMode,
  PlaceTable,
  Router,
  StopTable,
  StreetGraph,
  Timetable,
  fieldContours,
  journeyTo,
  maybeGunzip,
  rasterize,
  reachableArea,
  type CityManifest,
  type DayProfile,
  type FieldRequest,
  type GraphMeta,
  type JourneyState,
  type Journey,
  type MaskMeta,
  type PlacesMeta,
  type StopsMeta,
  type TimetableMeta,
  type FieldGrid,
} from "@reach/engine";
import type { ComputeRequest, FieldPayload, InitResult, PlaceIndex } from "./types.ts";

let base = "";
let manifest: CityManifest;
let graph: StreetGraph;
let router: Router;
let places: PlaceTable;
let mask: CoverageMask;
let stops: StopTable | null = null;
const loadingDays = new Map<DayProfile, Promise<void>>();
let last: { state: JourneyState; grid: FieldGrid; seconds: Float32Array } | null = null;

async function fetchBundle<M>(file: string): Promise<Bundle<M>> {
  const response = await fetch(`${base}/${file}`);
  if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status})`);
  return new Bundle<M>(await maybeGunzip(new Uint8Array(await response.arrayBuffer())));
}

const CELL_METERS: Record<string, number> = { walk: 20, bike: 30, transit: 30, car: 40 };

function ensureDay(day: DayProfile): Promise<void> {
  let pending = loadingDays.get(day);
  if (!pending) {
    const file = manifest.files.transit[day];
    pending = file
      ? fetchBundle<TimetableMeta>(file).then((bundle) => router.addTimetable(new Timetable(bundle, stops!.count)))
      : Promise.resolve();
    loadingDays.set(day, pending);
  }
  return pending;
}

function payload(request: ComputeRequest, state: JourneyState, seconds: Float32Array, segmentSpeed: Float32Array, started: number): FieldPayload {
  const maxSeconds = request.maxMinutes * 60;
  const grid = rasterize(graph, seconds, {
    maxSeconds,
    cellMeters: CELL_METERS[request.mode],
    spillMeters: 120,
    walkSpeed: request.options.walkSpeed,
    segmentSpeed,
    mask,
  });
  last = { state, grid, seconds };
  const placeSeconds = places.times(seconds, request.options.walkSpeed);
  const cutoffs = [15, 30, 45, 60, request.maxMinutes];
  const area = reachableArea(grid, cutoffs);
  const result: FieldPayload = {
    id: request.id,
    mode: request.mode,
    timing: request.timing,
    grid,
    placeSeconds,
    areas: Object.fromEntries(cutoffs.map((c, i) => [c, area[i]])),
    origin: { lon: state.origin.lon, lat: state.origin.lat },
    computeMs: performance.now() - started,
  };
  return Comlink.transfer(result, [grid.minutes.buffer, placeSeconds.buffer]);
}

const api = {
  async init(manifestUrl: string): Promise<InitResult> {
    base = manifestUrl.slice(0, manifestUrl.lastIndexOf("/"));
    const response = await fetch(manifestUrl, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Could not load the city manifest (HTTP ${response.status})`);
    manifest = await response.json();
    const [graphBundle, maskBundle, placesBundle] = await Promise.all([
      fetchBundle<GraphMeta>(manifest.files.streets),
      fetchBundle<MaskMeta>(manifest.files.mask),
      fetchBundle<PlacesMeta>(manifest.files.places),
    ]);
    graph = new StreetGraph(graphBundle);
    mask = new CoverageMask(maskBundle.meta, maskBundle.u8("bits"));
    places = new PlaceTable(placesBundle);
    router = new Router(graph, null, mask);
    const index: PlaceIndex = {
      lon: places.lon.slice(),
      lat: places.lat.slice(),
      category: places.category.slice(),
      kind: places.kind.slice(),
      meta: places.meta,
    };
    return Comlink.transfer({ manifest, places: index }, [index.lon.buffer, index.lat.buffer, index.category.buffer, index.kind.buffer]);
  },

  /** Loads stops and a day's timetable; walking works before this resolves. */
  async loadTransit(day: DayProfile): Promise<StopsMeta> {
    if (!stops) {
      stops = new StopTable(await fetchBundle<StopsMeta>(manifest.files.stops));
      const transitRouter = new Router(graph, stops, mask);
      router = transitRouter;
      loadingDays.clear();
    }
    await ensureDay(day);
    return stops.meta;
  },

  hasTransit(day: DayProfile): boolean {
    return !!stops && router.hasTimetable(day);
  },

  locate(lon: number, lat: number): { covered: boolean; label: string | null; snapped: [number, number] | null } {
    const result = router.locate(lon, lat, EdgeMode.WALK);
    if ("error" in result) return { covered: result.error !== "outside-coverage", label: null, snapped: null };
    const node = result.distA <= result.distB ? result.nodeA : result.nodeB;
    let names = graph.namesAt(node);
    if (names.length < 2) {
      const other = node === result.nodeA ? result.nodeB : result.nodeA;
      names = [...new Set([...names, ...graph.namesAt(other)])];
    }
    const label = names.length >= 2 ? `${names[0]} & ${names[1]}` : (names[0] ?? null);
    return { covered: true, label, snapped: [result.lon, result.lat] };
  },

  async compute(request: ComputeRequest): Promise<FieldPayload | { id: number; error: string }> {
    const started = performance.now();
    if (request.mode === "transit") await api.loadTransit(request.day);
    const fieldRequest: FieldRequest = { ...request, options: { ...DEFAULT_OPTIONS, ...request.options } };
    if (request.timing === "typical" && request.mode === "transit") {
      // Median over departures every 4 minutes across a 20-minute window.
      const departures = [0, 4, 8, 12, 16].map((m) => request.departure + m * 60);
      const exact = router.computeField(fieldRequest);
      if ("error" in exact) return { id: request.id, error: exact.error };
      const distribution = router.transitDistribution(fieldRequest, departures);
      if ("error" in distribution) return { id: request.id, error: distribution.error };
      return payload(request, exact.state, distribution.median, exact.segmentSpeed, started);
    }
    const result = router.computeField(fieldRequest);
    if ("error" in result) return { id: request.id, error: result.error };
    return payload(request, result.state, result.state.seconds, result.segmentSpeed, started);
  },

  /** How to reach a location (or place) from the last computed origin. */
  journey(lon: number, lat: number): (Journey & { routes?: StopsMeta["routes"] }) | null {
    if (!last) return null;
    const snap = graph.snap(lon, lat, EdgeMode.WALK, 200);
    if (!snap) return null;
    const { seconds } = last.state;
    const node = seconds[snap.nodeA] + snap.distA / 1.3 <= seconds[snap.nodeB] + snap.distB / 1.3 ? snap.nodeA : snap.nodeB;
    const journey = journeyTo(graph, stops, last.state, node);
    if (!journey) return null;
    // Report the time from the stored field so it matches what the map shows.
    const extra = (node === snap.nodeA ? snap.distA : snap.distB) / last.state.request.options.walkSpeed;
    const walkLeg = journey.legs[journey.legs.length - 1];
    if (walkLeg && (walkLeg.kind === "walk" || walkLeg.kind === "drive" || walkLeg.kind === "bike")) walkLeg.path.push([snap.lon, snap.lat]);
    return { ...journey, seconds: journey.seconds + extra };
  },

  contours(cutoffs: number[]) {
    if (!last) return null;
    return fieldContours(last.grid, cutoffs);
  },
};

export type EngineApi = typeof api;
Comlink.expose(api);
