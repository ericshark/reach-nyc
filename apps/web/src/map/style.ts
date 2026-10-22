import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { Theme } from "./colors.ts";

/**
 * A quiet, near-monochrome basemap on OpenFreeMap's OpenMapTiles vector tiles. Water is a
 * neutral gray so it never competes with the blue travel-time scale; streets stay legible
 * on top of the field.
 */
const PALETTE = {
  light: {
    land: "#efede7",
    water: "#d3d7da",
    park: "#e3e6d9",
    building: "#e3e0d8",
    buildingOutline: "#d8d4ca",
    minor: "#ffffff",
    major: "#ffffff",
    casing: "#dcd8cf",
    highway: "#fbfaf6",
    highwayCasing: "#cfcabf",
    rail: "#c3beb3",
    label: "#5f5c55",
    labelHalo: "#f4f2ec",
    roadLabel: "#8a867d",
    waterLabel: "#88939c",
    boundary: "#b9b4a9",
  },
  dark: {
    land: "#17181b",
    water: "#0c0e12",
    park: "#1a1e1b",
    building: "#202125",
    buildingOutline: "#26272c",
    minor: "#2a2c31",
    major: "#34363c",
    casing: "#1f2024",
    highway: "#3d4047",
    highwayCasing: "#1c1d21",
    rail: "#33353b",
    label: "#a4a7ae",
    labelHalo: "#141518",
    roadLabel: "#7c8088",
    waterLabel: "#59626d",
    boundary: "#3a3c42",
  },
};

const lineClass = (classes: string[]): ExpressionSpecification => ["match", ["get", "class"], classes, true, false];

export const FIELD_BEFORE_LAYER = "road-minor-casing";

export function basemapStyle(theme: Theme): StyleSpecification {
  const c = PALETTE[theme];
  const layers: LayerSpecification[] = [
    { id: "background", type: "background", paint: { "background-color": c.land } },
    {
      id: "park",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "park",
      paint: { "fill-color": c.park, "fill-opacity": 0.9 },
    },
    {
      id: "landcover-green",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "landcover",
      filter: lineClass(["grass", "wood", "farmland"]),
      paint: { "fill-color": c.park, "fill-opacity": 0.6 },
    },
    { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": c.water } },
    {
      id: "aeroway",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "aeroway",
      minzoom: 11,
      paint: { "fill-color": c.building, "fill-opacity": 0.6 },
    },
    {
      id: "building",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "building",
      minzoom: 14,
      paint: {
        "fill-color": c.building,
        "fill-outline-color": c.buildingOutline,
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 0.9],
      },
    },
    {
      id: FIELD_BEFORE_LAYER,
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 13,
      filter: lineClass(["minor", "service"]),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.casing,
        "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 13, 0.6, 18, 14],
        "line-opacity": theme === "dark" ? 0 : 0.6,
      },
    },
    {
      id: "road-path",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 15,
      filter: lineClass(["path", "track"]),
      paint: { "line-color": c.minor, "line-width": 1, "line-dasharray": [2, 1.5], "line-opacity": 0.7 },
    },
    {
      id: "road-minor",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 12,
      filter: lineClass(["minor", "service"]),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.minor,
        "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0.3, 18, 12],
        "line-opacity": theme === "dark" ? 0.9 : 0.85,
      },
    },
    {
      id: "road-major-casing",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 11,
      filter: lineClass(["primary", "secondary", "tertiary", "trunk"]),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.casing,
        "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 11, 1, 18, 20],
        "line-opacity": theme === "dark" ? 0 : 0.8,
      },
    },
    {
      id: "road-major",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 9,
      filter: lineClass(["primary", "secondary", "tertiary", "trunk"]),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.major,
        "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0.4, 18, 17],
      },
    },
    {
      id: "road-highway-casing",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 8,
      filter: lineClass(["motorway"]),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.highwayCasing,
        "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 8, 1, 18, 22],
      },
    },
    {
      id: "road-highway",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 8,
      filter: lineClass(["motorway"]),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.highway,
        "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 8, 0.6, 18, 18],
      },
    },
    {
      id: "rail",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 12,
      filter: ["all", lineClass(["rail", "transit"]), ["!=", ["get", "brunnel"], "tunnel"]],
      paint: { "line-color": c.rail, "line-width": 1, "line-dasharray": [3, 2] },
    },
    {
      id: "boundary",
      type: "line",
      source: "openmaptiles",
      "source-layer": "boundary",
      filter: ["all", ["<=", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
      paint: { "line-color": c.boundary, "line-width": 1, "line-dasharray": [3, 2] },
    },
    {
      id: "water-label",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "water_name",
      layout: {
        "text-field": ["get", "name:en"],
        "text-font": ["Noto Sans Italic"],
        "text-size": 12,
        "text-letter-spacing": 0.08,
      },
      paint: { "text-color": c.waterLabel, "text-halo-color": c.labelHalo, "text-halo-width": 1 },
    },
    {
      id: "road-label",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "transportation_name",
      minzoom: 14,
      layout: {
        "symbol-placement": "line",
        "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
        "text-font": ["Noto Sans Regular"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 14, 10, 18, 13],
      },
      paint: { "text-color": c.roadLabel, "text-halo-color": c.labelHalo, "text-halo-width": 1.2 },
    },
    {
      id: "place-label",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "place",
      filter: lineClass(["suburb", "neighbourhood", "quarter", "town", "village", "city"]),
      layout: {
        "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
        "text-font": ["Noto Sans Regular"],
        "text-size": ["match", ["get", "class"], "city", 15, ["suburb", "town"], 13, 11],
        "text-transform": ["match", ["get", "class"], ["suburb", "town", "city"], "uppercase", "none"],
        "text-letter-spacing": ["match", ["get", "class"], ["suburb", "town", "city"], 0.12, 0.02],
        "text-max-width": 8,
      },
      paint: { "text-color": c.label, "text-halo-color": c.labelHalo, "text-halo-width": 1.4 },
    },
  ];
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      openmaptiles: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution:
          '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
      },
    },
    layers,
  };
}

/** Basemap layers that should sit above Reach's overlays (labels). */
export const LABEL_LAYERS = ["water-label", "road-label", "place-label"];
