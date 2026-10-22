import { EdgeMode, GridIndex, LocalRuler, UNLINKED, encodeBundle, type StreetGraph } from "@reach/engine";
import type { MultiPolygon } from "../geo/polygons.ts";
import type { OsmPlace } from "../osm/extract.ts";
import { CATEGORIES, PARK_KINDS, categoryIndex, classifyOsm, type CategoryId } from "./categories.ts";

export interface PlaceRecord {
  category: CategoryId;
  kind: string;
  name: string;
  lon: number;
  lat: number;
  address?: string;
  hours?: string;
  website?: string;
  phone?: string;
  wheelchair?: string;
  /** Short fact such as "12 acres" or "about 15,000 sq ft". */
  detail?: string;
  source: string;
  /** Extra access points (e.g. sampled along a park boundary). */
  access?: [number, number][];
}

/** Columnar details shipped as JSON next to the binary place table. */
export interface PlaceDetails {
  sources: string[];
  name: string[];
  address: string[];
  hours: string[];
  website: string[];
  phone: string[];
  detail: string[];
  source: number[];
  /** Bit 1: wheelchair accessible per OSM; bit 2: not accessible. */
  flags: number[];
}

const titleCase = (value: string) =>
  value
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\b(Ii|Iii|Iv)\b/g, (m) => m.toUpperCase())
    .replace(/'S\b/g, "'s")
    .replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`);

function osmAddress(tags: Record<string, string>): string | undefined {
  const street = tags["addr:street"];
  if (!street) return undefined;
  return [tags["addr:housenumber"], street].filter(Boolean).join(" ");
}

export function osmPlaces(places: OsmPlace[]): PlaceRecord[] {
  const out: PlaceRecord[] = [];
  for (const place of places) {
    const classified = classifyOsm(place.tags);
    if (!classified) continue;
    const name = place.tags.name ?? place.tags.brand;
    if (!name && classified.category !== "park") continue;
    out.push({
      category: classified.category,
      kind: classified.kind,
      name: name ?? classified.kind,
      lon: place.lon,
      lat: place.lat,
      address: osmAddress(place.tags),
      hours: place.tags.opening_hours,
      website: place.tags.website ?? place.tags["contact:website"],
      phone: place.tags.phone ?? place.tags["contact:phone"],
      wheelchair: place.tags.wheelchair,
      source: "OpenStreetMap",
    });
  }
  return out;
}

const NOT_GROCERY = /\b(CVS|WALGREENS|DUANE READE|RITE AID|DOLLAR|PHARMACY|DRUG|MOBIL|SHELL|EXXON|SUNOCO|CITGO|SPEEDWAY|GULF|BP |GETTY|LUKOIL|AUTO|SMOKE|VAPE|TOBACCO|LIQUOR|WINE|GNC|STAPLES|TARGET|BEST BUY|HOME DEPOT|LOWE|BED BATH|BURLINGTON|MARSHALLS|TJ MAXX|NINETY NINE|99 CENT)\b/;

/** New York State licensed food stores; size separates supermarkets from delis. */
export function foodStorePlaces(rows: Record<string, string | { coordinates?: number[] }>[]): PlaceRecord[] {
  const out: PlaceRecord[] = [];
  for (const row of rows) {
    const point = row.georeference as { coordinates?: number[] } | undefined;
    if (!point?.coordinates) continue;
    const type = String(row.estab_type ?? "");
    if (!type.split(",").includes("A")) continue;
    const rawName = String(row.dba_name || row.entity_name || "");
    if (!rawName || NOT_GROCERY.test(rawName.toUpperCase())) continue;
    const squareFeet = Number(row.square_footage ?? 0);
    const [lon, lat] = point.coordinates;
    const name = titleCase(rawName);
    const address = titleCase(`${row.street_number ?? ""} ${row.street_name ?? ""}`.trim());
    const detail = squareFeet > 0 ? `about ${squareFeet.toLocaleString("en-US")} sq ft` : undefined;
    if (squareFeet >= 10000) out.push({ category: "grocery", kind: "Supermarket", name, lon, lat, address, detail, source: "NYS Retail Food Stores" });
    else if (squareFeet >= 4000) out.push({ category: "grocery", kind: "Grocery store", name, lon, lat, address, detail, source: "NYS Retail Food Stores" });
    else if (squareFeet > 0) out.push({ category: "convenience", kind: "Deli or bodega", name, lon, lat, address, detail, source: "NYS Retail Food Stores" });
  }
  return out;
}

const FACILITY_RULES: { match: (row: Record<string, string>) => boolean; category: CategoryId; kind: (row: Record<string, string>) => string }[] = [
  { match: (r) => r.factype === "HOSPITAL", category: "hospital", kind: () => "Hospital" },
  {
    match: (r) => r.facsubgrp === "HOSPITALS AND CLINICS" && /DIAGNOSTIC AND TREATMENT|CHILD HEALTH|HOSPITAL EXTENSION/.test(r.factype) && !/SCHOOL BASED|MOBILE/.test(r.factype),
    category: "health",
    kind: (r) => (/CHILD HEALTH/.test(r.factype) ? "Child health center" : "Clinic"),
  },
  { match: (r) => r.facgroup === "LIBRARIES" && r.facsubgrp === "PUBLIC LIBRARIES", category: "library", kind: () => "Public library" },
  {
    match: (r) => r.facgroup === "SCHOOLS (K-12)" && !/GED|SATELLITE/.test(r.factype),
    category: "school",
    kind: (r) => titleCase(r.factype.replace(/ - /g, ", ")).replace("K-8", "K–8"),
  },
  { match: (r) => r.facgroup === "DAY CARE AND PRE-KINDERGARTEN", category: "childcare", kind: (r) => (/PRE-?K/.test(r.factype + r.facsubgrp) ? "Pre-K" : "Childcare") },
  { match: (r) => r.facgroup === "HIGHER EDUCATION", category: "college", kind: () => "College" },
  { match: (r) => r.facsubgrp === "MUSEUMS", category: "culture", kind: () => "Museum" },
  {
    match: (r) => r.facgroup === "CULTURAL INSTITUTIONS" && /THEATER|MUSIC|DANCE|PERF/.test(r.factype),
    category: "culture",
    kind: (r) => (/THEATER/.test(r.factype) ? "Theater" : /MUSIC/.test(r.factype) ? "Music venue" : "Performing arts"),
  },
];

/** NYC Department of City Planning Facilities Database: authoritative public facilities. */
export function facilityPlaces(rows: Record<string, string>[]): PlaceRecord[] {
  const out: PlaceRecord[] = [];
  for (const row of rows) {
    const lon = Number(row.longitude);
    const lat = Number(row.latitude);
    if (!lon || !lat) continue;
    const rule = FACILITY_RULES.find((r) => r.match(row));
    if (!rule) continue;
    out.push({
      category: rule.category,
      kind: rule.kind(row),
      name: titleCase(row.facname),
      lon,
      lat,
      address: row.address ? titleCase(row.address) : undefined,
      source: "NYC Facilities Database",
    });
  }
  return out;
}

/** NYC Parks properties, with access points sampled along each park's edge. */
export function parkPlaces(features: { properties: Record<string, string>; polygons: MultiPolygon }[], ruler: LocalRuler): PlaceRecord[] {
  const out: PlaceRecord[] = [];
  for (const feature of features) {
    const p = feature.properties;
    const kind = PARK_KINDS[p.typecategory];
    if (!kind) continue;
    const acres = Number(p.acres ?? 0);
    if (kind === "Plaza" && acres < 0.1) continue;
    const access: [number, number][] = [];
    let sumLon = 0;
    let sumLat = 0;
    let count = 0;
    let largest: number[][] = [];
    for (const polygon of feature.polygons) if (polygon[0].length > largest.length) largest = polygon[0];
    for (const polygon of feature.polygons) {
      const ring = polygon[0];
      let since = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const [lon, lat] = ring[i];
        if (i > 0) since += ruler.distance(ring[i - 1][0], ring[i - 1][1], lon, lat);
        if (since >= 60) {
          access.push([lon, lat]);
          since = 0;
        }
      }
    }
    for (const [lon, lat] of largest) {
      sumLon += lon;
      sumLat += lat;
      count++;
    }
    if (!count) continue;
    out.push({
      category: "park",
      kind,
      name: p.signname || p.name311 || "Park",
      lon: sumLon / count,
      lat: sumLat / count,
      address: p.address ? titleCase(p.address) : undefined,
      detail: acres >= 1 ? `${acres >= 10 ? Math.round(acres) : acres.toFixed(1)} acres` : acres > 0 ? `${acres.toFixed(2)} acres` : undefined,
      source: "NYC Parks",
      access: access.slice(0, 160),
    });
  }
  return out;
}

const normalizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Removes OpenStreetMap places that duplicate an authoritative record of the same category
 * nearby (same building, or similar name within a short walk), keeping OSM's richer details
 * (hours, website) on the authoritative record.
 */
export function mergePlaces(authoritative: PlaceRecord[], osm: PlaceRecord[], ruler: LocalRuler, bounds: { west: number; south: number; east: number; north: number }): PlaceRecord[] {
  const boxes = new Float64Array(authoritative.length * 4);
  authoritative.forEach((p, i) => boxes.set([p.lon, p.lat, p.lon, p.lat], i * 4));
  const index = new GridIndex(boxes, bounds, 0.002, 0.0015);
  const kept: PlaceRecord[] = [...authoritative];
  const covered = new Set<CategoryId>(authoritative.map((p) => p.category));
  for (const place of osm) {
    if (!covered.has(place.category) || (place.category === "grocery" && place.kind !== "Supermarket")) {
      kept.push(place);
      continue;
    }
    let duplicate: PlaceRecord | null = null;
    const radius = 90;
    const dLon = radius / ruler.kx;
    const dLat = radius / ruler.ky;
    const name = normalizeName(place.name);
    index.query(place.lon - dLon, place.lat - dLat, place.lon + dLon, place.lat + dLat, (i) => {
      const other = authoritative[i];
      if (other.category !== place.category || duplicate) return;
      const distance = ruler.distance(place.lon, place.lat, other.lon, other.lat);
      const otherName = normalizeName(other.name);
      const similar = name.length > 3 && (otherName.includes(name.slice(0, 6)) || name.includes(otherName.slice(0, 6)));
      if (distance < 25 || similar) duplicate = other;
    });
    if (duplicate) {
      const target = duplicate as PlaceRecord;
      target.hours ??= place.hours;
      target.website ??= place.website;
      target.phone ??= place.phone;
      target.wheelchair ??= place.wheelchair;
      if (place.kind === "Hospital with ER") target.kind = place.kind;
    } else kept.push(place);
  }
  return kept;
}

export interface PlacesOutput {
  bytes: Uint8Array;
  details: PlaceDetails;
  counts: Record<string, number>;
}

/** Links places to the street network and packs them for the browser. */
export function packPlaces(places: PlaceRecord[], graph: StreetGraph, log: (m: string) => void): PlacesOutput {
  const kinds: string[] = [];
  const kindIndex = new Map<string, number>();
  const sources: string[] = [];
  const lonArr: number[] = [];
  const latArr: number[] = [];
  const category: number[] = [];
  const kind: number[] = [];
  const accessOffsets: number[] = [0];
  const accessA: number[] = [];
  const accessB: number[] = [];
  const accessDistA: number[] = [];
  const accessDistB: number[] = [];
  const details: PlaceDetails = { sources, name: [], address: [], hours: [], website: [], phone: [], detail: [], source: [], flags: [] };
  const counts: Record<string, number> = {};
  let unlinked = 0;

  // Spatial order keeps the details JSON and binary arrays compressible.
  places.sort((a, b) => a.lat - b.lat || a.lon - b.lon);
  for (const place of places) {
    const points = place.access?.length ? place.access : [[place.lon, place.lat] as [number, number]];
    const maxDistance = place.access?.length ? 60 : 150;
    const links: [number, number, number, number][] = [];
    for (const [lon, lat] of points) {
      const snap = graph.snap(lon, lat, EdgeMode.WALK, maxDistance);
      if (snap) links.push([snap.nodeA, snap.nodeB, snap.distA + snap.offset, snap.distB + snap.offset]);
    }
    if (!links.length) {
      unlinked++;
      continue;
    }
    let k = kindIndex.get(place.kind);
    if (k === undefined) {
      k = kinds.length;
      kinds.push(place.kind);
      kindIndex.set(place.kind, k);
    }
    let source = sources.indexOf(place.source);
    if (source < 0) source = sources.push(place.source) - 1;
    lonArr.push(Math.round(place.lon * 1e6));
    latArr.push(Math.round(place.lat * 1e6));
    category.push(categoryIndex(place.category));
    kind.push(k);
    for (const [a, b, da, db] of links) {
      accessA.push(a);
      accessB.push(b ?? UNLINKED);
      accessDistA.push(Math.round(da * 10) / 10);
      accessDistB.push(Math.round(db * 10) / 10);
    }
    accessOffsets.push(accessA.length);
    details.name.push(place.name);
    details.address.push(place.address ?? "");
    details.hours.push(place.hours ?? "");
    details.website.push(place.website ?? "");
    details.phone.push(place.phone ?? "");
    details.detail.push(place.detail ?? "");
    details.source.push(source);
    details.flags.push(place.wheelchair === "yes" ? 1 : place.wheelchair === "no" ? 2 : 0);
    counts[place.category] = (counts[place.category] ?? 0) + 1;
  }
  log(`  ${lonArr.length.toLocaleString()} places linked (${unlinked.toLocaleString()} too far from a street)`);
  const bytes = encodeBundle(
    { categories: CATEGORIES, kinds },
    {
      placeLon: { data: Int32Array.from(lonArr), delta: true },
      placeLat: { data: Int32Array.from(latArr), delta: true },
      placeCategory: { data: Uint8Array.from(category) },
      placeKind: { data: Uint16Array.from(kind) },
      accessOffsets: { data: Uint32Array.from(accessOffsets), delta: true },
      accessA: { data: Uint32Array.from(accessA) },
      accessB: { data: Uint32Array.from(accessB) },
      accessDistA: { data: Float32Array.from(accessDistA) },
      accessDistB: { data: Float32Array.from(accessDistB) },
    },
  );
  return { bytes, details, counts };
}
