import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { sampleGrid } from "@reach/engine";
import { engine } from "../engine/client.ts";
import { fetchJsonGz } from "../state/controller.ts";
import { useApp } from "../state/store.ts";
import { useTheme } from "../ui/theme.ts";
import { categoryColor } from "../features/places/categories.ts";
import { basemapStyle, FIELD_BEFORE_LAYER, LABEL_LAYERS } from "./style.ts";
import { TravelTimeLayer } from "./TravelTimeLayer.ts";
import type { Theme } from "./colors.ts";

// MapLibre locates its worker next to its own module, which bundlers relocate; point to it explicitly.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

type Collection = GeoJSON.FeatureCollection;
const EMPTY: Collection = { type: "FeatureCollection", features: [] };

/** World polygon with covered land cut out, used to dim everything Reach doesn't cover. */
function outsideMask(coverage: Collection): Collection {
  const holes: GeoJSON.Position[][] = [];
  for (const feature of coverage.features) {
    const geometry = feature.geometry as GeoJSON.MultiPolygon;
    for (const polygon of geometry.coordinates) holes.push(polygon[0]);
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [
            // A regional frame rather than the whole world: world-spanning polygons
            // get clipped badly at the antimeridian.
            [
              [-76.5, 39.0],
              [-71.0, 39.0],
              [-71.0, 42.5],
              [-76.5, 42.5],
              [-76.5, 39.0],
            ],
            ...holes,
          ],
        },
      },
    ],
  };
}

interface Overlays {
  outside: Collection;
  routes: Collection;
  stations: Collection;
}

function addOverlays(map: MapLibreMap, layer: TravelTimeLayer, overlays: Overlays | null, theme: Theme) {
  if (!map.getLayer(layer.id)) map.addLayer(layer, FIELD_BEFORE_LAYER);
  const firstLabel = LABEL_LAYERS.find((id) => map.getLayer(id));
  const dark = theme === "dark";
  const add = (id: string, data: Collection) => {
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data });
  };
  add("outside", overlays?.outside ?? EMPTY);
  add("routes", overlays?.routes ?? EMPTY);
  add("stations", overlays?.stations ?? EMPTY);
  add("places", EMPTY);
  add("journey", EMPTY);
  add("selected", EMPTY);

  const layers: maplibregl.LayerSpecification[] = [
    {
      id: "outside",
      type: "fill",
      source: "outside",
      paint: { "fill-color": dark ? "#050506" : "#fbfaf7", "fill-opacity": dark ? 0.62 : 0.72 },
    },
    {
      id: "bus-routes",
      type: "line",
      source: "routes",
      minzoom: 13,
      filter: ["==", ["get", "type"], 3],
      paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-opacity": dark ? 0.35 : 0.3 },
    },
    {
      id: "rail-routes-casing",
      type: "line",
      source: "routes",
      filter: ["!=", ["get", "type"], 3],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": dark ? "#141518" : "#ffffff",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 6.5],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.2, 14, 0.7],
      },
    },
    {
      id: "rail-routes",
      type: "line",
      source: "routes",
      filter: ["!=", ["get", "type"], 3],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.9, 13, 1.6, 16, 3.4],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 10, ["match", ["get", "type"], 4, 0.3, 0.42], 14, ["match", ["get", "type"], 4, 0.6, 0.9]],
        "line-dasharray": ["match", ["get", "type"], 4, ["literal", [2, 2]], ["literal", [1, 0]]],
      },
    },
    {
      id: "stations",
      type: "circle",
      source: "stations",
      minzoom: 11.5,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 11.5, 2, 16, 5],
        "circle-color": dark ? "#e8eaee" : "#ffffff",
        "circle-stroke-color": dark ? "#5b5f66" : "#3b3a36",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11.5, 1, 16, 1.6],
      },
    },
    {
      id: "station-labels",
      type: "symbol",
      source: "stations",
      minzoom: 14,
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-offset": [0, 1.1],
        "text-anchor": "top",
        "text-optional": true,
      },
      paint: { "text-color": dark ? "#c9ccd2" : "#3b3a36", "text-halo-color": dark ? "#141518" : "#ffffff", "text-halo-width": 1.4 },
    },
    {
      id: "places",
      type: "circle",
      source: "places",
      minzoom: 12.5,
      paint: {
        "circle-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 13.2, 1],
        "circle-stroke-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 13.2, 1],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12.5, 2, 16, 5.5],
        "circle-color": ["get", "color"],
        "circle-stroke-color": dark ? "#141518" : "#ffffff",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 12.5, 0.6, 16, 1.6],
      },
    },
    {
      id: "place-labels",
      type: "symbol",
      source: "places",
      minzoom: 15.5,
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-offset": [0, 0.9],
        "text-anchor": "top",
        "text-optional": true,
        "text-max-width": 9,
      },
      paint: { "text-color": dark ? "#c9ccd2" : "#45433e", "text-halo-color": dark ? "#141518" : "#ffffff", "text-halo-width": 1.3 },
    },
    {
      id: "journey-casing",
      type: "line",
      source: "journey",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": dark ? "#0b0c0e" : "#ffffff", "line-width": 7, "line-opacity": 0.85 },
    },
    {
      id: "journey",
      type: "line",
      source: "journey",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["match", ["get", "kind"], "ride", 4.5, 3],
        "line-dasharray": ["match", ["get", "kind"], ["walk", "transfer"], ["literal", [0.1, 1.8]], ["literal", [1, 0]]],
      },
    },
    {
      id: "selected",
      type: "circle",
      source: "selected",
      paint: {
        "circle-radius": 9,
        "circle-color": ["get", "color"],
        "circle-stroke-color": dark ? "#0b0c0e" : "#ffffff",
        "circle-stroke-width": 3,
      },
    },
  ];
  for (const spec of layers) if (!map.getLayer(spec.id)) map.addLayer(spec, spec.id === "outside" ? undefined : firstLabel);
  // The outside mask sits above labels so neighboring states read as out of focus.
}

export function MapView() {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const layerRef = useRef(new TravelTimeLayer());
  const overlaysRef = useRef<Overlays | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const lastOrigin = useRef<string>("");
  const theme = useTheme();
  const themeRef = useRef(theme);
  const manifest = useApp((s) => s.manifest);
  const field = useApp((s) => s.field);
  const origin = useApp((s) => s.origin);
  const cutoff = useApp((s) => s.cutoff);

  useEffect(() => {
    const start = useApp.getState().origin;
    const map = new maplibregl.Map({
      container: container.current!,
      style: basemapStyle(themeRef.current),
      center: start ? [start.lon, start.lat] : [-73.96, 40.73],
      zoom: 11.2,
      minZoom: 9,
      maxZoom: 18.5,
      maxBounds: [
        [-75.2, 40.0],
        [-72.8, 41.5],
      ],
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    // Keep the origin centered in the part of the map the panel doesn't cover.
    const pad = () => {
      const mobile = window.innerWidth < 900;
      map.setPadding(mobile ? { top: 0, left: 0, right: 0, bottom: window.innerHeight * 0.45 } : { top: 0, bottom: 0, right: 0, left: 400 });
    };
    pad();
    if (start) map.jumpTo({ center: [start.lon, start.lat] });
    window.addEventListener("resize", pad);
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    mapRef.current = map;
    const layer = layerRef.current;
    map.on("style.load", () => addOverlays(map, layer, overlaysRef.current, themeRef.current));

    map.on("click", (event) => {
      const hits = map.queryRenderedFeatures(event.point, { layers: ["places"] });
      if (hits.length) {
        useApp.setState({ selectedPlace: Number(hits[0].properties.index) });
        return;
      }
      useApp.setState({
        origin: { lon: event.lngLat.lng, lat: event.lngLat.lat, label: "Dropped pin" },
        selectedPlace: null,
      });
      void engine.locate(event.lngLat.lng, event.lngLat.lat).then((info) => {
        const current = useApp.getState().origin;
        if (current && current.lon === event.lngLat.lng && info.label) {
          useApp.setState({ origin: { ...current, label: info.label, detail: "Dropped pin" } });
        }
      });
    });

    let hoverTimer = 0;
    map.on("mousemove", (event) => {
      const { field: current } = useApp.getState();
      const onPlace = map.queryRenderedFeatures(event.point, { layers: ["places"] }).length > 0;
      map.getCanvas().style.cursor = onPlace ? "pointer" : "crosshair";
      if (!current) return;
      const minutes = sampleGrid(current.grid, event.lngLat.lng, event.lngLat.lat);
      useApp.setState({ hover: { lon: event.lngLat.lng, lat: event.lngLat.lat, minutes, x: event.point.x, y: event.point.y } });
      window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(() => void showJourney(map, event.lngLat.lng, event.lngLat.lat), 70);
    });
    map.getCanvas().addEventListener("mouseleave", () => {
      useApp.setState({ hover: null });
      if (useApp.getState().selectedPlace === null) (map.getSource("journey") as GeoJSONSource | undefined)?.setData(EMPTY);
    });
    if (import.meta.env.DEV) (window as unknown as { reachMap: MapLibreMap }).reachMap = map;
    return () => {
      // React StrictMode mounts twice in development: forget everything tied to this map.
      markerRef.current = null;
      lastOrigin.current = "";
      mapRef.current = null;
      window.removeEventListener("resize", pad);
      map.remove();
    };
  }, []);

  useEffect(() => {
    if (theme === themeRef.current) return;
    themeRef.current = theme;
    layerRef.current.setTheme(theme);
    mapRef.current?.setStyle(basemapStyle(theme), { diff: false });
  }, [theme]);

  useEffect(() => {
    if (!manifest) return;
    void Promise.all([
      fetchJsonGz<Collection>(manifest.files.coverage),
      fetchJsonGz<Collection>(manifest.files.routes),
      fetchJsonGz<Collection>(manifest.files.stations),
    ]).then(([coverage, routes, stations]) => {
      overlaysRef.current = { outside: outsideMask(coverage), routes, stations };
      const map = mapRef.current;
      if (!map) return;
      (map.getSource("outside") as GeoJSONSource | undefined)?.setData(overlaysRef.current.outside);
      (map.getSource("routes") as GeoJSONSource | undefined)?.setData(routes);
      (map.getSource("stations") as GeoJSONSource | undefined)?.setData(stations);
    });
  }, [manifest]);

  useEffect(() => {
    if (!field) return;
    const key = `${field.origin.lon},${field.origin.lat}`;
    layerRef.current.setField(field.grid, key !== lastOrigin.current);
    lastOrigin.current = key;
  }, [field]);

  useEffect(() => layerRef.current.setCutoff(cutoff), [cutoff]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !origin) return;
    if (!markerRef.current) {
      const element = document.createElement("div");
      element.className = "origin-marker";
      element.innerHTML = '<span class="origin-pulse"></span><span class="origin-dot"></span>';
      element.setAttribute("aria-label", "Starting point");
      markerRef.current = new maplibregl.Marker({ element, draggable: true }).setLngLat([origin.lon, origin.lat]).addTo(map);
      markerRef.current.on("dragend", () => {
        const at = markerRef.current!.getLngLat();
        useApp.setState({ origin: { lon: at.lng, lat: at.lat, label: "Dropped pin" } });
        void engine.locate(at.lng, at.lat).then((info) => {
          const current = useApp.getState().origin;
          if (current && current.lon === at.lng && info.label) useApp.setState({ origin: { ...current, label: info.label, detail: "Dropped pin" } });
        });
      });
    } else markerRef.current.setLngLat([origin.lon, origin.lat]);
    const bounds = map.getBounds();
    if (!bounds.contains([origin.lon, origin.lat])) map.flyTo({ center: [origin.lon, origin.lat], zoom: Math.max(map.getZoom(), 12.5), duration: 900 });
  }, [origin]);

  useMapPlaces(mapRef);
  useSelectedJourney(mapRef);
  return <div ref={container} className="map" role="application" aria-label="Map. Click to set a starting point." />;
}

let journeyRequest = 0;
async function showJourney(map: MapLibreMap, lon: number, lat: number) {
  const id = ++journeyRequest;
  const journey = await engine.journey(lon, lat);
  if (id !== journeyRequest) return;
  useApp.setState({ hoverJourney: journey });
  drawJourney(map, journey);
}

export function drawJourney(map: MapLibreMap, journey: Awaited<ReturnType<typeof engine.journey>>) {
  const source = map.getSource("journey") as GeoJSONSource | undefined;
  if (!source) return;
  if (!journey) {
    source.setData(EMPTY);
    return;
  }
  const routes = useApp.getState().transitMeta?.routes;
  const dark = document.documentElement.dataset.theme === "dark";
  source.setData({
    type: "FeatureCollection",
    features: journey.legs
      .filter((leg) => leg.path.length >= 2)
      .map((leg) => ({
        type: "Feature",
        properties: {
          kind: leg.kind,
          color: leg.kind === "ride" && routes && leg.route !== undefined ? routes[leg.route].color : dark ? "#e8eaee" : "#26251f",
        },
        geometry: { type: "LineString", coordinates: leg.path },
      })),
  });
}

function useMapPlaces(mapRef: React.RefObject<MapLibreMap | null>) {
  const field = useApp((s) => s.field);
  const places = useApp((s) => s.places);
  const details = useApp((s) => s.placeDetails);
  const categories = useApp((s) => s.categories);
  const cutoff = useApp((s) => s.cutoff);
  useEffect(() => {
    const map = mapRef.current;
    const source = map?.getSource("places") as GeoJSONSource | undefined;
    if (!map || !source) return;
    if (!field || !places || !categories.length) {
      source.setData(EMPTY);
      return;
    }
    const wanted = new Set(categories.map((id) => places.meta.categories.findIndex((c) => c.id === id)));
    const features: GeoJSON.Feature[] = [];
    for (let i = 0; i < places.category.length; i++) {
      if (!wanted.has(places.category[i])) continue;
      const seconds = field.placeSeconds[i];
      if (!(seconds <= cutoff * 60)) continue;
      const category = places.meta.categories[places.category[i]];
      features.push({
        type: "Feature",
        properties: { index: i, color: categoryColor(category.id), name: details?.name[i] ?? "", minutes: Math.round(seconds / 60) },
        geometry: { type: "Point", coordinates: [places.lon[i] / 1e6, places.lat[i] / 1e6] },
      });
    }
    source.setData({ type: "FeatureCollection", features });
  }, [mapRef, field, places, details, categories, cutoff]);
}

function useSelectedJourney(mapRef: React.RefObject<MapLibreMap | null>) {
  const selected = useApp((s) => s.selectedPlace);
  const places = useApp((s) => s.places);
  const field = useApp((s) => s.field);
  useEffect(() => {
    const map = mapRef.current;
    const source = map?.getSource("selected") as GeoJSONSource | undefined;
    if (!map || !source) return;
    if (selected === null || !places) {
      source.setData(EMPTY);
      drawJourney(map, null);
      return;
    }
    const lon = places.lon[selected] / 1e6;
    const lat = places.lat[selected] / 1e6;
    const category = places.meta.categories[places.category[selected]];
    source.setData({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { color: categoryColor(category.id) }, geometry: { type: "Point", coordinates: [lon, lat] } }],
    });
    void engine.journey(lon, lat).then((journey) => drawJourney(map, journey));
    if (!map.getBounds().contains([lon, lat])) map.easeTo({ center: [lon, lat], duration: 700 });
  }, [mapRef, selected, places, field]);
}
