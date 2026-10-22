import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { CityManifest, DayProfile } from "@reach/engine";
import type { CityConfig } from "./city.ts";
import { fetchSource, type SourceRecord } from "./fetch.ts";
import { readAreaFeatures } from "./geo/polygons.ts";
import { extractOsm } from "./osm/extract.ts";
import { buildCoverageOutline, buildMask, buildNeighborhoods } from "./stages/context.ts";
import { buildPlaces } from "./stages/places.ts";
import { Publisher } from "./stages/publish.ts";
import { buildStreets } from "./stages/streets.ts";
import { buildTransit } from "./stages/transit.ts";

const ROOT = resolve(import.meta.dirname, "../../..");

const { values } = parseArgs({
  options: {
    city: { type: "string", default: "nyc" },
    /** Reuse cached downloads without contacting servers. */
    offline: { type: "boolean", default: false },
    /** Also write raw (uncompressed) bundles to data/work for benchmarks and validation. */
    "keep-work": { type: "boolean", default: false },
    out: { type: "string" },
  },
});

const started = performance.now();
const log = (message: string) => {
  const seconds = ((performance.now() - started) / 1000).toFixed(1).padStart(6);
  console.log(`[${seconds}s] ${message}`);
};

const city: CityConfig = (await import(join(ROOT, "cities", values.city!, "city.config.ts"))).default;
const cacheDir = join(ROOT, "data", "cache");
const workDir = join(ROOT, "data", "work", city.id);
const outDir = values.out ? resolve(values.out) : join(ROOT, "apps", "web", "public", "data", city.id);
mkdirSync(workDir, { recursive: true });
const offline = values.offline!;

log(`Building ${city.name}`);
const sources: (SourceRecord & { label: string; license: string })[] = [];
const fetchJson = async (source: { id: string; url: string; label?: string; license?: string }) => {
  const record = await fetchSource(source.id, source.url, join(cacheDir, "opendata", `${source.id}.json`), { offline });
  sources.push({ ...record, label: source.label ?? source.id, license: source.license ?? "" });
  return JSON.parse(readFileSync(record.file, "utf8"));
};

log("Fetching boundaries");
const osmRecord = await fetchSource(city.osm.id, city.osm.url, join(cacheDir, "osm", city.osm.url.split("/").pop()!), { offline });
sources.push({ ...osmRecord, label: city.osm.label, license: city.osm.license });
const routingArea = readAreaFeatures(await fetchJson(city.routingArea));
const land = readAreaFeatures(await fetchJson(city.land));
const neighborhoodAreas = readAreaFeatures(await fetchJson(city.neighborhoods));
log(`  ${routingArea.length} routing areas, ${land.length} land areas, ${neighborhoodAreas.length} neighborhoods`);

log("Extracting OpenStreetMap");
const osm = extractOsm(osmRecord.file, city.bounds, join(workDir, "osm-extract.bin"), log);
log(`  ${osm.ways.length.toLocaleString()} street ways, ${osm.places.length.toLocaleString()} tagged places`);

log("Building street graph");
const streets = buildStreets(city, osm, routingArea, log);

const today = new Intl.DateTimeFormat("en-CA", { timeZone: city.timezone, year: "numeric", month: "2-digit", day: "2-digit" })
  .format(new Date())
  .replaceAll("-", "");
log("Compiling transit schedules");
const transit = await buildTransit(city, streets.graph, cacheDir, today, offline, log);

log("Compiling places");
const places = await buildPlaces(city, osm, streets.graph, fetchJson, log);

log("Building masks and neighborhoods");
const mask = buildMask(land, city.bounds);
const neighborhoods = buildNeighborhoods(city, neighborhoodAreas);
const coverage = buildCoverageOutline(land);

log("Publishing");
const publisher = new Publisher(outDir);
const transitFiles: Partial<Record<DayProfile, string>> = {};
for (const [day, timetable] of Object.entries(transit.output.timetables)) {
  transitFiles[day as DayProfile] = publisher.add(`transit-${day}`, `transit-${day}`, "bin", timetable!.bytes);
}
const files: CityManifest["files"] = {
  streets: publisher.add("streets", "streets", "bin", streets.bytes),
  stops: publisher.add("stops", "stops", "bin", transit.output.stopsBytes),
  transit: transitFiles,
  places: publisher.add("places", "places", "bin", places.bytes),
  placeDetails: publisher.json("placeDetails", "place-details", places.details),
  mask: publisher.add("mask", "mask", "bin", mask),
  routes: publisher.json("routes", "routes", transit.output.routeLines),
  stations: publisher.json("stations", "stations", transit.output.stations),
  neighborhoods: publisher.json("neighborhoods", "neighborhoods", neighborhoods),
  coverage: publisher.json("coverage", "coverage", coverage),
};
const builtAt = new Date().toISOString();
const iso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const manifest: CityManifest = {
  schema: 1,
  version: builtAt.slice(0, 16).replace(/[-:T]/g, ""),
  builtAt,
  city: { id: city.id, name: city.name, timezone: city.timezone, center: city.center, bounds: streets.graph.bounds },
  files,
  sizes: Object.fromEntries(Object.entries(publisher.files).map(([k, v]) => [k, { bytes: v.bytes, compressedBytes: v.compressedBytes }])),
  serviceDates: {
    weekday: iso(transit.dates.weekday),
    saturday: iso(transit.dates.saturday),
    sunday: iso(transit.dates.sunday),
  },
  feeds: transit.feeds.map((f) => ({
    id: f.id,
    label: f.label,
    license: f.license,
    url: f.url,
    status: f.status,
    reason: f.reason,
    dates: f.dates,
    validThrough: f.validThrough,
    lastModified: f.source.lastModified,
  })),
  sources: sources.map((s) => ({ id: s.id, label: s.label, url: s.url, license: s.license, lastModified: s.lastModified, fetchedAt: s.fetchedAt })),
  notes: transit.notes,
  stats: { ...streets.stats, ...transit.output.stats },
  placeCounts: places.counts,
};
publisher.writeManifest(manifest);
for (const [key, file] of Object.entries(publisher.files)) {
  log(`  ${key.padEnd(18)} ${(file.compressedBytes / 1e6).toFixed(2).padStart(6)} MB  (${(file.bytes / 1e6).toFixed(1)} MB raw)`);
}

// Download budgets from the implementation plan; phones must be able to load a city.
const BUDGET_MB: Record<string, number> = { streets: 8, "transit-weekday": 15, "transit-saturday": 15, "transit-sunday": 15 };
const overBudget = Object.entries(BUDGET_MB).filter(([key, mb]) => (publisher.files[key]?.compressedBytes ?? 0) > mb * 1e6);
for (const [key, mb] of overBudget) console.error(`  ✗ ${key} exceeds its ${mb} MB compressed budget`);
if (overBudget.length) process.exitCode = 1;

if (values["keep-work"]) {
  writeFileSync(join(workDir, "streets.bin"), streets.bytes);
  writeFileSync(join(workDir, "stops.bin"), transit.output.stopsBytes);
  writeFileSync(join(workDir, "places.bin"), places.bytes);
  writeFileSync(join(workDir, "mask.bin"), mask);
  for (const [day, t] of Object.entries(transit.output.timetables)) writeFileSync(join(workDir, `transit-${day}.bin`), t!.bytes);
}
log(`Done → ${outDir}`);
