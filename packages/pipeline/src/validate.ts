import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  Bundle,
  CoverageMask,
  DEFAULT_OPTIONS,
  EdgeMode,
  Router,
  StopTable,
  StreetGraph,
  Timetable,
  journeyTo,
  type CityManifest,
  type MaskMeta,
  type TravelMode,
} from "@reach/engine";

/**
 * Realism spot checks: well-known New York trips with a plausible door-to-door range.
 * The ranges are rough expectations (scheduled running times plus typical walking and
 * waiting), meant to catch gross errors such as missing transfers or broken links; they
 * are not independent ground truth. Writes docs/validation.md.
 */
const ROOT = resolve(import.meta.dirname, "../../..");
const dir = join(ROOT, "apps/web/public/data/nyc");
const manifest: CityManifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const load = <M>(file: string) => {
  const bytes = gunzipSync(readFileSync(join(dir, file)));
  return new Bundle<M>(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const graph = new StreetGraph(load(manifest.files.streets));
const stops = new StopTable(load(manifest.files.stops));
const maskBundle = load<MaskMeta>(manifest.files.mask);
const router = new Router(graph, stops, new CoverageMask(maskBundle.meta, maskBundle.u8("bits")));
router.addTimetable(new Timetable(load(manifest.files.transit.weekday!), stops.count));
router.addTimetable(new Timetable(load(manifest.files.transit.sunday!), stops.count));

type Place = [string, number, number];
const P: Record<string, Place> = {
  unionSq: ["Union Square", -73.9906, 40.7358],
  timesSq: ["Times Square", -73.9855, 40.758],
  wallSt: ["Wall St & William St", -74.0091, 40.7068],
  jamaica: ["Jamaica Center", -73.8018, 40.7022],
  coney: ["Coney Island (Stillwell Av)", -73.9812, 40.5772],
  grandCentral: ["Grand Central", -73.9772, 40.7527],
  yankee: ["Yankee Stadium", -73.9262, 40.8296],
  boroughHall: ["Borough Hall, Brooklyn", -73.9903, 40.6928],
  flushing: ["Flushing Main St", -73.8303, 40.7596],
  stGeorge: ["St. George, Staten Island", -74.0735, 40.6437],
  whitehall: ["Whitehall St", -74.0130, 40.7030],
  bedford: ["Bedford Av, Williamsburg", -73.9571, 40.7172],
  fordham: ["Fordham Rd", -73.8987, 40.8616],
  penn: ["Penn Station", -73.9936, 40.7506],
  washSq: ["Washington Square arch", -73.9973, 40.7313],
  fortGreene: ["Fort Greene Park", -73.9762, 40.6915],
  laGuardia: ["LaGuardia Airport (Terminal B)", -73.8710, 40.7740],
};

interface Check {
  from: Place;
  to: Place;
  mode: TravelMode;
  day?: "weekday" | "sunday";
  hour: number;
  range: [number, number];
  why: string;
}

const CHECKS: Check[] = [
  { from: P.unionSq, to: P.timesSq, mode: "transit", hour: 8.5, range: [10, 20], why: "N/Q/R/W, two express stops" },
  { from: P.timesSq, to: P.wallSt, mode: "transit", hour: 8.5, range: [15, 26], why: "2/3 express" },
  { from: P.timesSq, to: P.jamaica, mode: "transit", hour: 8.5, range: [38, 55], why: "E train end to end" },
  { from: P.timesSq, to: P.coney, mode: "transit", hour: 8.5, range: [50, 72], why: "N/Q/D to Stillwell Av" },
  { from: P.grandCentral, to: P.yankee, mode: "transit", hour: 8.5, range: [18, 32], why: "4 express" },
  { from: P.boroughHall, to: P.flushing, mode: "transit", hour: 8.5, range: [45, 75], why: "via Manhattan to the 7, or LIRR" },
  { from: P.whitehall, to: P.stGeorge, mode: "transit", hour: 8.5, range: [25, 50], why: "Staten Island Ferry, 25 min crossing plus wait" },
  { from: P.bedford, to: P.unionSq, mode: "transit", hour: 8.5, range: [10, 20], why: "L train" },
  { from: P.fordham, to: P.timesSq, mode: "transit", hour: 8.5, range: [30, 50], why: "B/D or Metro-North to Grand Central" },
  { from: P.jamaica, to: P.penn, mode: "transit", hour: 8.5, range: [25, 45], why: "LIRR ~20 min, or E train" },
  { from: P.timesSq, to: P.wallSt, mode: "transit", day: "sunday", hour: 2, range: [18, 45], why: "overnight local service, longer waits" },
  { from: P.unionSq, to: P.washSq, mode: "walk", hour: 12, range: [9, 15], why: "about 0.6 mi" },
  { from: P.fortGreene, to: P.unionSq, mode: "bike", hour: 12, range: [18, 32], why: "Manhattan Bridge bike path, ~4 mi" },
  { from: P.timesSq, to: P.laGuardia, mode: "car", hour: 8.5, range: [25, 55], why: "rush-hour estimate via RFK or Queensboro" },
];

const lines: string[] = [];
let passed = 0;
for (const check of CHECKS) {
  const [, lon, lat] = check.from;
  const result = router.computeField({
    lon,
    lat,
    mode: check.mode,
    day: check.day ?? "weekday",
    departure: check.hour * 3600,
    maxMinutes: 120,
    options: DEFAULT_OPTIONS,
  });
  if ("error" in result) throw new Error(result.error);
  const snap = graph.snap(check.to[1], check.to[2], EdgeMode.WALK, 300)!;
  const node = result.state.seconds[snap.nodeA] <= result.state.seconds[snap.nodeB] ? snap.nodeA : snap.nodeB;
  const minutes = result.state.seconds[node] / 60;
  const journey = journeyTo(graph, stops, result.state, node);
  const via = journey?.legs
    .filter((l) => l.kind === "ride")
    .map((l) => stops.meta.routes[l.route!].shortName)
    .join(" → ");
  const ok = minutes >= check.range[0] && minutes <= check.range[1];
  if (ok) passed++;
  const when = `${check.day === "sunday" ? "Sun" : "Weekday"} ${String(Math.floor(check.hour)).padStart(2, "0")}:${check.hour % 1 ? "30" : "00"}`;
  lines.push(
    `| ${check.from[0]} → ${check.to[0]} | ${check.mode} | ${when} | ${minutes.toFixed(1)} | ${check.range[0]}–${check.range[1]} | ${ok ? "✓" : "✗"} | ${via || "—"} | ${check.why} |`,
  );
  console.log(`${ok ? "PASS" : "FAIL"}  ${check.from[0]} → ${check.to[0]} (${check.mode}): ${minutes.toFixed(1)} min, expected ${check.range[0]}–${check.range[1]}${via ? ` via ${via}` : ""}`);
}

const doc = `# Validation

Generated by \`node packages/pipeline/src/validate.ts\` on data build ${manifest.version}
(weekday schedules for ${manifest.serviceDates.weekday}, Sunday ${manifest.serviceDates.sunday}).

## Realism spot checks

Door-to-door times for well-known trips, leaving at exactly the stated minute. The ranges are
rough expectations from scheduled running times plus typical walking and waiting. They catch
gross errors such as missing transfers, unlinked stations or broken bridges. They are not
independent ground truth: an independent comparison with Conveyal R5 (via r5py) is the next
validation step.

**${passed} of ${CHECKS.length} within range.**

| Trip | Mode | Leaving | Reach (min) | Expected | | Vehicles | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
${lines.join("\n")}

## Algorithm correctness

- RAPTOR is property-tested against a brute-force earliest-arrival search on thousands of random
  timetables (\`packages/engine/test/raptor.test.ts\`).
- Street search, one-way and step-free rules, rasterization, contours and journey
  reconstruction have unit tests (\`packages/engine/test/street.test.ts\`).

## Performance

\`npm run bench\` reports medians over ten origins in all five boroughs. On the development machine
(WSL2, Node 24): walking field ~25 ms; transit field ~200 ms; rasterizing a full 90-minute field
80–200 ms; hover journeys under 1 ms. The plan's original 60 ms raster budget assumed CPU contours on
the interactive path; contours moved to GPU isolines, and fields now always cover 90 minutes so the
time-limit slider never recomputes. The working budget is ≤ 700 ms for a complete transit update.
`;
writeFileSync(join(ROOT, "docs/validation.md"), doc);
console.log(`\n${passed}/${CHECKS.length} within range → docs/validation.md`);
