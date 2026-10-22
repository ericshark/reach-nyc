import { BikeInfra, EdgeMode, SegmentFlag, roadClassId, type RoadClass } from "@reach/engine";

export interface WayAttributes {
  roadClass: number;
  /** Mode bits allowed from the way's first node toward its last, and in reverse. */
  forward: number;
  backward: number;
  bike: number;
  flags: number;
  maxSpeedKmh: number;
  name: string;
}

const CLASS_BY_HIGHWAY: Record<string, RoadClass> = {
  motorway: "motorway",
  motorway_link: "motorway_link",
  trunk: "trunk",
  trunk_link: "trunk_link",
  primary: "primary",
  primary_link: "primary_link",
  secondary: "secondary",
  secondary_link: "secondary_link",
  tertiary: "tertiary",
  tertiary_link: "tertiary_link",
  unclassified: "unclassified",
  residential: "residential",
  road: "residential",
  living_street: "living_street",
  service: "service",
  pedestrian: "pedestrian",
  footway: "footway",
  path: "path",
  cycleway: "cycleway",
  steps: "steps",
  track: "track",
  corridor: "corridor",
  platform: "platform",
  busway: "busway",
  bridleway: "path",
};

const DRIVABLE = new Set<RoadClass>([
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "living_street",
  "service",
]);

const PEDESTRIAN_ONLY = new Set<RoadClass>([
  "pedestrian",
  "footway",
  "sidewalk",
  "crossing",
  "steps",
  "corridor",
  "platform",
]);

const YES = new Set(["yes", "designated", "permissive", "destination", "customers", "official"]);
const NO = new Set(["no", "private", "use_sidepath", "discouraged_no"]);

function allowed(tags: Record<string, string>, keys: string[], fallback: boolean): boolean {
  for (const key of keys) {
    const value = tags[key];
    if (value === undefined) continue;
    if (YES.has(value)) return true;
    if (NO.has(value) || value === "dismount") return false;
  }
  return fallback;
}

/** "25 mph" → 40, "40" → 40, otherwise 0 (unknown). */
export function parseMaxSpeed(value: string | undefined): number {
  if (!value) return 0;
  const match = /^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?$/i.exec(value.trim());
  if (!match) return 0;
  const number = Number(match[1]);
  const kmh = match[2]?.toLowerCase() === "mph" ? number * 1.609344 : number;
  return Math.min(255, Math.round(kmh));
}

function bikeInfra(tags: Record<string, string>, roadClass: RoadClass): number {
  if (roadClass === "cycleway") return BikeInfra.PROTECTED;
  if (roadClass === "path" && YES.has(tags.bicycle ?? "")) return BikeInfra.PATH;
  if (roadClass === "path") return BikeInfra.PATH;
  const values = [
    tags.cycleway,
    tags["cycleway:both"],
    tags["cycleway:left"],
    tags["cycleway:right"],
  ].filter(Boolean) as string[];
  if (values.some((v) => v === "track" || v === "opposite_track")) return BikeInfra.PROTECTED;
  if (values.some((v) => v === "lane" || v === "opposite_lane")) return BikeInfra.LANE;
  if (values.some((v) => v === "shared_lane" || v === "share_busway" || v === "shared")) return BikeInfra.SHARED;
  return BikeInfra.NONE;
}

/**
 * Interprets an OSM highway way for walking, cycling and driving, following common
 * OpenStreetMap routing conventions with New York specifics (no sidewalk riding).
 * Returns null for ways nobody may use (construction, proposed, private, ferries).
 */
export function interpretWay(tags: Record<string, string>): WayAttributes | null {
  const highway = tags.highway;
  let roadClass: RoadClass | undefined = CLASS_BY_HIGHWAY[highway];
  if (!roadClass) return null;
  if (tags.area === "yes" && roadClass !== "pedestrian" && roadClass !== "footway") return null;
  if (roadClass === "footway" && tags.footway === "sidewalk") roadClass = "sidewalk";
  if (roadClass === "footway" && tags.footway === "crossing") roadClass = "crossing";
  if (tags.indoor === "yes" && roadClass === "footway") roadClass = "corridor";

  const generalAccess = tags.access;
  const generalOk = generalAccess === undefined || !NO.has(generalAccess);

  const motorway = roadClass === "motorway" || roadClass === "motorway_link";
  let walk = allowed(tags, ["foot"], generalOk && !motorway && roadClass !== "busway");
  if (roadClass === "trunk" || roadClass === "trunk_link") walk = allowed(tags, ["foot"], generalOk);

  const bikeDefault = generalOk && !motorway && !PEDESTRIAN_ONLY.has(roadClass) && roadClass !== "busway";
  const ride = allowed(tags, ["bicycle"], bikeDefault);

  const drive =
    DRIVABLE.has(roadClass) &&
    allowed(tags, ["motorcar", "motor_vehicle", "vehicle"], generalOk) &&
    tags.service !== "emergency_access";

  if (!walk && !ride && !drive) return null;

  const oneway = tags.oneway;
  const impliedOneway =
    motorway || tags.junction === "roundabout" || tags.junction === "circular";
  let direction: 0 | 1 | -1 = 0;
  if (oneway === "yes" || oneway === "true" || oneway === "1") direction = 1;
  else if (oneway === "-1" || oneway === "reverse") direction = -1;
  else if (oneway !== "no" && impliedOneway) direction = 1;

  const bikeContraflow =
    tags["oneway:bicycle"] === "no" ||
    /^opposite/.test(tags.cycleway ?? "") ||
    tags["cycleway:left:oneway"] === "-1" ||
    tags["cycleway:right:oneway"] === "-1";

  let forward = 0;
  let backward = 0;
  if (walk) {
    forward |= EdgeMode.WALK | EdgeMode.BIKE_PUSH;
    backward |= EdgeMode.WALK | EdgeMode.BIKE_PUSH;
  }
  if (ride) {
    if (direction >= 0 || bikeContraflow) forward |= EdgeMode.BIKE;
    if (direction <= 0 || bikeContraflow) backward |= EdgeMode.BIKE;
  }
  if (drive) {
    if (direction >= 0) forward |= EdgeMode.CAR;
    if (direction <= 0) backward |= EdgeMode.CAR;
  }

  let flags = 0;
  if (roadClass === "steps") flags |= SegmentFlag.STEPS;
  if (tags.bridge && tags.bridge !== "no") flags |= SegmentFlag.BRIDGE;
  if (tags.tunnel && tags.tunnel !== "no") flags |= SegmentFlag.TUNNEL;
  if (tags.lit === "yes") flags |= SegmentFlag.LIT;

  return {
    roadClass: roadClassId(roadClass),
    forward,
    backward,
    bike: ride ? bikeInfra(tags, roadClass) : BikeInfra.NONE,
    flags,
    maxSpeedKmh: parseMaxSpeed(tags.maxspeed),
    name: tags.name ?? (roadClass === "sidewalk" || roadClass === "crossing" ? "" : (tags.ref ?? "")),
  };
}
