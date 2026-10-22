import type { StreetGraph } from "@reach/engine";
import type { CityConfig } from "../city.ts";
import { readAreaFeatures } from "../geo/polygons.ts";
import type { OsmExtract } from "../osm/extract.ts";
import { facilityPlaces, foodStorePlaces, mergePlaces, osmPlaces, packPlaces, parkPlaces, type PlacesOutput } from "../places/build.ts";

export async function buildPlaces(
  city: CityConfig,
  osm: OsmExtract,
  graph: StreetGraph,
  fetchJson: (source: { id: string; url: string }) => Promise<unknown>,
  log: (m: string) => void,
): Promise<PlacesOutput> {
  const authoritative = [];
  if (city.places.foodStores) {
    const stores = foodStorePlaces((await fetchJson(city.places.foodStores)) as Record<string, string>[]);
    log(`  ${stores.length.toLocaleString()} licensed food stores`);
    authoritative.push(...stores);
  }
  if (city.places.facilities) {
    const facilities = facilityPlaces((await fetchJson(city.places.facilities)) as Record<string, string>[]);
    log(`  ${facilities.length.toLocaleString()} public facilities`);
    authoritative.push(...facilities);
  }
  if (city.places.parks) {
    const parks = parkPlaces(readAreaFeatures((await fetchJson(city.places.parks)) as Parameters<typeof readAreaFeatures>[0]), graph.ruler);
    log(`  ${parks.length.toLocaleString()} parks`);
    authoritative.push(...parks);
  }
  const fromOsm = osmPlaces(osm.places);
  log(`  ${fromOsm.length.toLocaleString()} OpenStreetMap places`);
  const merged = mergePlaces(authoritative, fromOsm, graph.ruler, graph.bounds);
  return packPlaces(merged, graph, log);
}
