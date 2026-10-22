import { Bundle, StreetGraph, encodeBundle, type GraphMeta } from "@reach/engine";
import type { CityConfig } from "../city.ts";
import { buildStreetGraph, type GraphWay } from "../graph/build.ts";
import { insideFeature, insidePolygons, type AreaFeature } from "../geo/polygons.ts";
import type { OsmExtract } from "../osm/extract.ts";
import { interpretWay } from "../osm/tags.ts";

export interface StreetsResult {
  bytes: Uint8Array;
  graph: StreetGraph;
  stats: Record<string, number>;
}

export function zoneFunction(city: CityConfig, routingArea: AreaFeature[]) {
  const zones = city.drivingZones.map((zone) => ({
    zone: zone.zone,
    area: zone.areaName ? routingArea.find((f) => f.properties[city.routingArea.nameField] === zone.areaName) : undefined,
    ring: zone.ring,
  }));
  return (lon: number, lat: number): number => {
    let result = 0;
    for (const zone of zones) {
      if (zone.area && !insideFeature(lon, lat, zone.area)) continue;
      if (zone.ring && !insidePolygons(lon, lat, [[zone.ring]])) continue;
      result = zone.zone;
    }
    return result;
  };
}

export function buildStreets(city: CityConfig, osm: OsmExtract, routingArea: AreaFeature[], log: (m: string) => void): StreetsResult {
  const ways: GraphWay[] = [];
  let skipped = 0;
  for (const way of osm.ways) {
    const attrs = interpretWay(way.tags);
    if (attrs) ways.push({ refs: way.refs, attrs });
    else skipped++;
  }
  log(`  ${ways.length.toLocaleString()} usable street ways (${skipped.toLocaleString()} skipped)`);

  const inside = (lon: number, lat: number) => routingArea.some((f) => insideFeature(lon, lat, f));
  const output = buildStreetGraph({
    ways,
    lon: osm.lon,
    lat: osm.lat,
    inside,
    zoneOf: zoneFunction(city, routingArea),
    minComponentNodes: 40,
    center: city.center,
  });
  log(
    `  graph: ${output.stats.nodes.toLocaleString()} nodes, ${output.stats.segments.toLocaleString()} segments, ` +
      `${output.stats.edges.toLocaleString()} directed edges, ${output.stats.droppedComponents} fragments dropped, ` +
      `${output.stats.carNodes.toLocaleString()} nodes in the driving network`,
  );
  const bytes = encodeBundle(output.meta, output.sections);
  const graph = new StreetGraph(new Bundle<GraphMeta>(bytes.slice().buffer));
  return { bytes, graph, stats: output.stats };
}
