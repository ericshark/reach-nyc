import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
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
  rasterize,
  type CityManifest,
  type MaskMeta,
  type TravelMode,
} from "@reach/engine";

/**
 * Times the engine on the published city data from a spread of origins and compares the
 * medians with the performance budgets in docs/implementation-plan.md. Run after
 * `npm run data:build`. Times are machine-dependent; budgets assume a mid-range laptop.
 */
const ROOT = resolve(import.meta.dirname, "../../..");
const dir = join(ROOT, "apps/web/public/data/nyc");
const manifest: CityManifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const load = <M>(file: string) => {
  const bytes = gunzipSync(readFileSync(join(dir, file)));
  return new Bundle<M>(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

let t = performance.now();
const graph = new StreetGraph(load(manifest.files.streets));
const loadGraphMs = performance.now() - t;
const stops = new StopTable(load(manifest.files.stops));
const maskBundle = load<MaskMeta>(manifest.files.mask);
const mask = new CoverageMask(maskBundle.meta, maskBundle.u8("bits"));
const places = new PlaceTable(load(manifest.files.places));
const router = new Router(graph, stops, mask);
t = performance.now();
router.addTimetable(new Timetable(load(manifest.files.transit.weekday!), stops.count));
const loadTimetableMs = performance.now() - t;

const ORIGINS: [string, number, number][] = [
  ["Union Square", -73.9906, 40.7358],
  ["Harlem 125th", -73.9449, 40.8075],
  ["Williamsburg", -73.9571, 40.7144],
  ["Park Slope", -73.9806, 40.6715],
  ["Flatbush", -73.9597, 40.6409],
  ["Astoria", -73.923, 40.7644],
  ["Jamaica", -73.8073, 40.7027],
  ["Fordham", -73.8987, 40.8616],
  ["St. George", -74.0776, 40.6437],
  ["Canarsie", -73.9028, 40.6365],
];

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const CELL: Record<TravelMode, number> = { walk: 20, bike: 30, transit: 30, car: 40 };

console.log(`Graph load ${loadGraphMs.toFixed(0)} ms, weekday timetable load ${loadTimetableMs.toFixed(0)} ms\n`);
const rows: { mode: string; field: number; raster: number; contours: number; journey: number; places: number }[] = [];
for (const mode of ["walk", "bike", "transit", "car"] as TravelMode[]) {
  const field: number[] = [];
  const raster: number[] = [];
  const contour: number[] = [];
  const journey: number[] = [];
  const placeTimes: number[] = [];
  for (const [, lon, lat] of ORIGINS) {
    const request = { lon, lat, mode, day: "weekday" as const, departure: 8.5 * 3600, maxMinutes: 90, options: DEFAULT_OPTIONS };
    router.computeField(request); // warm-up for this origin's caches
    t = performance.now();
    const result = router.computeField(request);
    field.push(performance.now() - t);
    if ("error" in result) throw new Error(`${mode} from ${lon},${lat}: ${result.error}`);
    t = performance.now();
    const grid = rasterize(graph, result.state.seconds, {
      maxSeconds: 90 * 60,
      cellMeters: CELL[mode],
      spillMeters: 120,
      walkSpeed: DEFAULT_OPTIONS.walkSpeed,
      segmentSpeed: result.segmentSpeed,
      mask,
    });
    raster.push(performance.now() - t);
    t = performance.now();
    fieldContours(grid, [15, 30, 45, 60]);
    contour.push(performance.now() - t);
    t = performance.now();
    places.times(result.state.seconds, DEFAULT_OPTIONS.walkSpeed);
    placeTimes.push(performance.now() - t);
    const target = graph.snap(lon + 0.03, lat + 0.02, EdgeMode.WALK, 500);
    if (target) {
      t = performance.now();
      journeyTo(graph, stops, result.state, target.nodeA);
      journey.push(performance.now() - t);
    }
  }
  rows.push({ mode, field: median(field), raster: median(raster), contours: median(contour), journey: median(journey), places: median(placeTimes) });
}

const fmt = (ms: number) => `${ms.toFixed(0).padStart(5)} ms`;
console.log("mode      field      raster     contours   journey    places");
for (const r of rows) console.log(`${r.mode.padEnd(8)} ${fmt(r.field)}  ${fmt(r.raster)}  ${fmt(r.contours)}  ${fmt(r.journey)}  ${fmt(r.places)}`);

// Contours are not on the interactive path (the GPU draws isolines); rasters cover the
// full 90-minute field so the cutoff slider never recomputes.
const checks: [string, number, number][] = [
  ["walk field", rows[0].field, 150],
  ["transit field", rows[2].field, 700],
  ["transit field + raster + places", rows[2].field + rows[2].raster + rows[2].places, 700],
  ["hover journey (transit)", rows[2].journey, 16],
  ["raster, 90-minute field (worst mode)", Math.max(...rows.map((r) => r.raster)), 250],
];
console.log("\nBudgets (medians across origins):");
for (const [name, value, budget] of checks) console.log(`  ${value <= budget ? "PASS" : "OVER"}  ${name}: ${value.toFixed(0)} ms (budget ${budget} ms)`);
