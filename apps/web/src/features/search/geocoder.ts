import MiniSearch from "minisearch";
import { fetchJsonGz } from "../../state/controller.ts";
import { useApp } from "../../state/store.ts";

export interface SearchResult {
  id: string;
  label: string;
  detail: string;
  lon: number;
  lat: number;
  kind: "neighborhood" | "station" | "place" | "address" | "elsewhere";
}

interface LocalDoc {
  id: string;
  name: string;
  detail: string;
  lon: number;
  lat: number;
  kind: SearchResult["kind"];
  boost: number;
}

let localIndex: Promise<MiniSearch<LocalDoc>> | null = null;

function centroid(geometry: GeoJSON.MultiPolygon): [number, number] {
  let lon = 0;
  let lat = 0;
  let n = 0;
  let largest = geometry.coordinates[0][0];
  for (const polygon of geometry.coordinates) if (polygon[0].length > largest.length) largest = polygon[0];
  for (const [x, y] of largest) {
    lon += x;
    lat += y;
    n++;
  }
  return [lon / n, lat / n];
}

/** Neighborhoods, stations and named places, searchable offline in the browser. */
function buildLocalIndex(): Promise<MiniSearch<LocalDoc>> {
  localIndex ??= (async () => {
    const { manifest, places, placeDetails, transitMeta } = useApp.getState();
    if (!manifest) throw new Error("City data not loaded");
    const [neighborhoods, stations] = await Promise.all([
      fetchJsonGz<GeoJSON.FeatureCollection>(manifest.files.neighborhoods),
      fetchJsonGz<GeoJSON.FeatureCollection>(manifest.files.stations),
    ]);
    const docs: LocalDoc[] = [];
    for (const f of neighborhoods.features) {
      const p = f.properties as { id: string; name: string; borough: string; residential: boolean };
      const [lon, lat] = centroid(f.geometry as GeoJSON.MultiPolygon);
      for (const [i, part] of p.name.split(/-(?=[A-Z])/).entries()) {
        docs.push({ id: `n:${p.id}:${i}`, name: part.trim(), detail: `Neighborhood · ${p.borough}`, lon, lat, kind: "neighborhood", boost: p.residential ? 3 : 1.5 });
      }
    }
    for (const f of stations.features) {
      const p = f.properties as { station: number; name: string; routes: string };
      const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
      const lines = transitMeta
        ? [...new Set(p.routes.split(",").map((r) => transitMeta.routes[Number(r)]?.shortName))].slice(0, 6).join(" ")
        : "";
      docs.push({ id: `s:${p.station}`, name: p.name, detail: lines ? `Station · ${lines}` : "Station", lon, lat, kind: "station", boost: 2 });
    }
    if (places && placeDetails) {
      for (let i = 0; i < placeDetails.name.length; i++) {
        const category = places.meta.categories[places.category[i]];
        const kind = places.meta.kinds[places.kind[i]];
        docs.push({
          id: `p:${i}`,
          name: placeDetails.name[i],
          detail: [kind ?? category.label, placeDetails.address[i]].filter(Boolean).join(" · "),
          lon: places.lon[i] / 1e6,
          lat: places.lat[i] / 1e6,
          kind: "place",
          boost: category.id === "park" || category.id === "college" || category.id === "hospital" ? 1.4 : 1,
        });
      }
    }
    const index = new MiniSearch<LocalDoc>({
      fields: ["name"],
      storeFields: ["name", "detail", "lon", "lat", "kind", "boost"],
      searchOptions: { prefix: true, fuzzy: 0.15, boostDocument: (_id, _term, stored) => (stored?.boost as number) ?? 1 },
    });
    index.addAll(docs);
    return index;
  })();
  return localIndex;
}

export function warmSearch() {
  void buildLocalIndex().catch(() => {
    localIndex = null;
  });
}

/** GeoSearch returns building names in capitals; "ASTORIA HOUSES" → "Astoria Houses". */
const tidy = (text: string) =>
  text === text.toUpperCase() ? text.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (_, d, s) => d + s.toLowerCase()) : text;

async function geoSearch(text: string, signal: AbortSignal): Promise<SearchResult[]> {
  const url = `https://geosearch.planninglabs.nyc/v2/autocomplete?text=${encodeURIComponent(text)}`;
  const response = await fetch(url, { signal });
  if (!response.ok) return [];
  const data = (await response.json()) as GeoJSON.FeatureCollection;
  return data.features.slice(0, 6).map((f, i) => {
    const p = f.properties as { label?: string; name?: string; borough?: string; neighbourhood?: string };
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    return {
      id: `g:${i}:${p.label}`,
      label: tidy(p.name ?? p.label ?? text),
      detail: [p.neighbourhood, p.borough].filter(Boolean).join(", ") || "Address",
      lon,
      lat,
      kind: "address" as const,
    };
  });
}

async function photon(text: string, signal: AbortSignal): Promise<SearchResult[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=4&lat=40.73&lon=-73.95&lang=en`;
  const response = await fetch(url, { signal });
  if (!response.ok) return [];
  const data = (await response.json()) as GeoJSON.FeatureCollection;
  return data.features.map((f, i) => {
    const p = f.properties as Record<string, string | undefined>;
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    const label = p.name ?? [p.housenumber, p.street].filter(Boolean).join(" ");
    return {
      id: `ph:${i}:${label}`,
      label: label || text,
      detail: [p.city, p.state, p.country].filter(Boolean).join(", "),
      lon,
      lat,
      kind: "elsewhere" as const,
    };
  });
}

/**
 * Local matches first (instant, offline), then NYC addresses from NYC Planning's GeoSearch.
 * Photon (OpenStreetMap) answers only when nothing in New York matches.
 */
export async function search(text: string, signal: AbortSignal): Promise<SearchResult[]> {
  const query = text.trim();
  if (query.length < 2) return [];
  const local = (await buildLocalIndex())
    .search(query)
    .slice(0, 5)
    .map((hit) => ({
      id: String(hit.id),
      label: hit.name as string,
      detail: hit.detail as string,
      lon: hit.lon as number,
      lat: hit.lat as number,
      kind: hit.kind as SearchResult["kind"],
    }));
  const looksLikeAddress = /^\d/.test(query);
  let remote: SearchResult[] = [];
  try {
    remote = await geoSearch(query, signal);
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
  }
  const combined = looksLikeAddress ? [...remote, ...local] : [...local, ...remote];
  if (!combined.length) {
    try {
      return await photon(query, signal);
    } catch (error) {
      if ((error as Error).name === "AbortError") throw error;
      return [];
    }
  }
  const seen = new Set<string>();
  return combined.filter((r) => {
    const key = `${r.label.toLowerCase()}|${r.lon.toFixed(3)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}
