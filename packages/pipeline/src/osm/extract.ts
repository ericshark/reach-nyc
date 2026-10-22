import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { Bundle, encodeBundle, type Bounds } from "@reach/engine";
import { readPbf } from "./pbf.ts";

/** Way tags used by street interpretation; everything else is dropped to keep the cache small. */
const STREET_KEYS = new Set([
  "highway",
  "footway",
  "area",
  "indoor",
  "access",
  "foot",
  "bicycle",
  "motorcar",
  "motor_vehicle",
  "vehicle",
  "service",
  "oneway",
  "oneway:bicycle",
  "junction",
  "cycleway",
  "cycleway:both",
  "cycleway:left",
  "cycleway:right",
  "cycleway:left:oneway",
  "cycleway:right:oneway",
  "bridge",
  "tunnel",
  "lit",
  "maxspeed",
  "name",
  "ref",
]);

const PLACE_KEYS = ["amenity", "shop", "leisure", "tourism", "healthcare", "craft", "office"];
const DETAIL_KEYS = [
  "name",
  "brand",
  "cuisine",
  "opening_hours",
  "website",
  "contact:website",
  "phone",
  "contact:phone",
  "wheelchair",
  "emergency",
  "healthcare:speciality",
  "addr:housenumber",
  "addr:street",
  "addr:city",
  "addr:postcode",
  "sport",
  "religion",
  "check_date",
];

export interface OsmPlace {
  osm: string;
  lon: number;
  lat: number;
  tags: Record<string, string>;
}

export interface OsmExtract {
  lon: Float64Array;
  lat: Float64Array;
  ways: { refs: Int32Array; tags: Record<string, string> }[];
  places: OsmPlace[];
  /** Subway and rail entrances (railway=subway_entrance / train_station_entrance). */
  entrances: OsmPlace[];
}

class GrowableF64 {
  data = new Float64Array(1 << 20);
  length = 0;
  push(v: number): void {
    if (this.length === this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
  view(): Float64Array {
    return this.data.subarray(0, this.length);
  }
}

function pickTags(tags: Record<string, string>, keys: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) if (tags[key] !== undefined) out[key] = tags[key];
  return out;
}

function placeTags(tags: Record<string, string>): Record<string, string> | null {
  if (!PLACE_KEYS.some((k) => tags[k] !== undefined)) return null;
  return pickTags(tags, [...PLACE_KEYS, ...DETAIL_KEYS]);
}

function extractFresh(pbfPath: string, bounds: Bounds, log: (msg: string) => void): OsmExtract {
  const ids = new GrowableF64();
  const lons = new GrowableF64();
  const lats = new GrowableF64();
  const places: OsmPlace[] = [];
  const entrances: OsmPlace[] = [];
  const rawWays: { refs: Int32Array; tags: Record<string, string> }[] = [];
  let lastId = -Infinity;
  let sorted = true;
  let waysStarted = false;
  let idArray: Float64Array | null = null;

  const indexOf = (id: number): number => {
    const a = idArray!;
    let lo = 0;
    let hi = a.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = a[mid];
      if (v === id) return mid;
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  };

  readPbf(pbfPath, {
    wantNodeTags: true,
    wayKeys: new Set(["highway", ...PLACE_KEYS]),
    node(id, lon, lat, tags) {
      if (waysStarted) throw new Error("PBF nodes after ways: file must be sorted (type then id)");
      if (lon < bounds.west || lon > bounds.east || lat < bounds.south || lat > bounds.north) return;
      if (id < lastId) sorted = false;
      lastId = id;
      ids.push(id);
      lons.push(lon);
      lats.push(lat);
      if (!tags) return;
      const railway = tags.railway;
      if (railway === "subway_entrance" || railway === "train_station_entrance") {
        entrances.push({ osm: `n${id}`, lon, lat, tags: pickTags(tags, ["railway", "name", "wheelchair", "ref"]) });
      }
      const picked = placeTags(tags);
      if (picked) places.push({ osm: `n${id}`, lon, lat, tags: picked });
    },
    way(way) {
      if (!waysStarted) {
        waysStarted = true;
        if (!sorted) throw new Error("PBF node ids are not sorted");
        idArray = ids.view();
        log(`  ${idArray.length.toLocaleString()} nodes inside the city bounds`);
      }
      const dense: number[] = [];
      for (const ref of way.refs) dense.push(indexOf(ref));
      if (way.tags.highway) {
        // Split into runs of nodes inside the bounds.
        let run: number[] = [];
        const flush = () => {
          if (run.length >= 2) rawWays.push({ refs: Int32Array.from(run), tags: pickTags(way.tags, STREET_KEYS) });
          run = [];
        };
        for (const d of dense) {
          if (d < 0) flush();
          else run.push(d);
        }
        flush();
      }
      const picked = placeTags(way.tags);
      if (picked) {
        const found = dense.filter((d) => d >= 0);
        if (found.length) {
          let lon = 0;
          let lat = 0;
          for (const d of found) {
            lon += lons.data[d];
            lat += lats.data[d];
          }
          places.push({ osm: `w${way.id}`, lon: lon / found.length, lat: lat / found.length, tags: picked });
        }
      }
    },
    progress(f) {
      if (Math.round(f * 100) % 10 === 0) log(`  reading OSM ${Math.round(f * 100)}%`);
    },
  });

  // Keep only coordinates referenced by street ways.
  const used = new Int32Array(ids.length).fill(-1);
  let count = 0;
  for (const way of rawWays) for (const d of way.refs) if (used[d] === -1) used[d] = count++;
  const lon = new Float64Array(count);
  const lat = new Float64Array(count);
  for (let d = 0; d < ids.length; d++) {
    if (used[d] === -1) continue;
    lon[used[d]] = lons.data[d];
    lat[used[d]] = lats.data[d];
  }
  for (const way of rawWays) for (let i = 0; i < way.refs.length; i++) way.refs[i] = used[way.refs[i]];
  return { lon, lat, ways: rawWays, places, entrances };
}

/** Binary cache of the extract so repeated builds skip the full PBF pass. */
function writeCache(path: string, extract: OsmExtract, sourceMtime: number): void {
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const intern = (s: string) => {
    let i = stringIndex.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      stringIndex.set(s, i);
    }
    return i;
  };
  const refOffsets = new Uint32Array(extract.ways.length + 1);
  let total = 0;
  extract.ways.forEach((w, i) => {
    total += w.refs.length;
    refOffsets[i + 1] = total;
  });
  const refs = new Int32Array(total);
  const tagOffsets = new Uint32Array(extract.ways.length + 1);
  const tagPairs: number[] = [];
  extract.ways.forEach((w, i) => {
    refs.set(w.refs, refOffsets[i]);
    for (const [k, v] of Object.entries(w.tags)) tagPairs.push(intern(k), intern(v));
    tagOffsets[i + 1] = tagPairs.length;
  });
  const bytes = encodeBundle(
    { sourceMtime, strings, places: extract.places, entrances: extract.entrances },
    {
      lon: { data: extract.lon },
      lat: { data: extract.lat },
      refOffsets: { data: refOffsets },
      refs: { data: refs },
      tagOffsets: { data: tagOffsets },
      tagPairs: { data: Uint32Array.from(tagPairs) },
    },
  );
  writeFileSync(path, bytes);
}

function readCache(path: string, sourceMtime: number): OsmExtract | null {
  if (!existsSync(path)) return null;
  const buffer = readFileSync(path);
  const bundle = new Bundle<{ sourceMtime: number; strings: string[]; places: OsmPlace[]; entrances: OsmPlace[] }>(
    buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  );
  if (bundle.meta.sourceMtime !== sourceMtime) return null;
  const refOffsets = bundle.u32("refOffsets");
  const refs = bundle.i32("refs");
  const tagOffsets = bundle.u32("tagOffsets");
  const tagPairs = bundle.u32("tagPairs");
  const { strings } = bundle.meta;
  const ways = [];
  for (let i = 0; i + 1 < refOffsets.length; i++) {
    const tags: Record<string, string> = {};
    for (let k = tagOffsets[i]; k < tagOffsets[i + 1]; k += 2) tags[strings[tagPairs[k]]] = strings[tagPairs[k + 1]];
    ways.push({ refs: refs.slice(refOffsets[i], refOffsets[i + 1]), tags });
  }
  return {
    lon: bundle.f64("lon"),
    lat: bundle.f64("lat"),
    ways,
    places: bundle.meta.places,
    entrances: bundle.meta.entrances,
  };
}

export function extractOsm(pbfPath: string, bounds: Bounds, cachePath: string, log: (msg: string) => void): OsmExtract {
  const mtime = statSync(pbfPath).mtimeMs;
  const cached = readCache(cachePath, mtime);
  if (cached) {
    log(`  using cached OSM extract (${cached.ways.length.toLocaleString()} street ways)`);
    return cached;
  }
  const extract = extractFresh(pbfPath, bounds, log);
  writeCache(cachePath, extract, mtime);
  return extract;
}
