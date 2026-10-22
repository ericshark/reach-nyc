import {
  EdgeMode,
  GridIndex,
  RouteType,
  StreetSearch,
  UNLINKED,
  encodeBundle,
  walkCosts,
  DEFAULT_OPTIONS,
  type DayProfile,
  type RouteInfo,
  type StationInfo,
  type StreetGraph,
} from "@reach/engine";
import type { FeedConfig } from "../city.ts";
import { activeServices, type Feed, type GtfsTrip } from "./feed.ts";

export interface FeedPlan {
  feed: Feed;
  config: FeedConfig;
  /** Service date (YYYYMMDD) used for each day profile, or null if the feed has no service. */
  dates: Partial<Record<DayProfile, string>>;
}

interface Instance {
  feed: Feed;
  trip: GtfsTrip;
  stops: number[];
  flags: number[];
  arrival: number[];
  departure: number[];
}

export interface TransitOutput {
  stopsBytes: Uint8Array;
  timetables: Partial<Record<DayProfile, { bytes: Uint8Array; date: string; trips: number; patterns: number }>>;
  routeLines: GeoJsonFeatureCollection;
  stations: GeoJsonFeatureCollection;
  stats: Record<string, number>;
}

interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } }[];
}

const DAY_SECONDS = 86400;
const MAX_TRANSFER_WALK = 8 * 60;
const EXPRESS_BUS = /^(BM|BXM|BxM|QM|SIM|X)\d/;

/** Seconds between street level and the vehicle, by route type. */
function accessSecondsFor(type: number): number {
  switch (type) {
    case RouteType.SUBWAY:
      return 60;
    case RouteType.RAIL:
      return 120;
    case RouteType.FERRY:
      return 120;
    case RouteType.AERIAL:
      return 60;
    case RouteType.TRAM:
      return 30;
    default:
      return 0;
  }
}

function previousDate(date: string): string {
  const d = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10).replaceAll("-", "");
}

function normalizeColor(color: string, fallback: string): string {
  return /^[0-9a-fA-F]{6}$/.test(color) ? `#${color.toUpperCase()}` : fallback;
}

/**
 * Douglas–Peucker simplification in degrees (tolerance ~ meters / 111000). Closed rings are
 * split at the point farthest from the start, since a closed ring's chord has no length.
 */
export function simplifyLine(points: [number, number][], tolerance: number): [number, number][] {
  if (points.length < 3) return points;
  const first = points[0];
  const last = points[points.length - 1];
  if (first[0] === last[0] && first[1] === last[1] && points.length > 4) {
    let far = 1;
    let farDistance = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const d = Math.hypot(points[i][0] - first[0], points[i][1] - first[1]);
      if (d > farDistance) {
        farDistance = d;
        far = i;
      }
    }
    const a = simplifyLine(points.slice(0, far + 1), tolerance);
    const b = simplifyLine(points.slice(far), tolerance);
    return [...a, ...b.slice(1)];
  }
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const cos = Math.cos((points[0][1] * Math.PI) / 180);
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let worstDistance = 0;
    const ax = points[a][0] * cos;
    const ay = points[a][1];
    const bx = points[b][0] * cos;
    const by = points[b][1];
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const px = points[i][0] * cos;
      const py = points[i][1];
      const distance = Math.abs(dy * px - dx * py + bx * ay - by * ax) / length;
      if (distance > worstDistance) {
        worstDistance = distance;
        worst = i;
      }
    }
    if (worst >= 0 && worstDistance > tolerance) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Rejects trips whose times decrease along the route or span more than the 18 hours a
 * 16-bit offset can hold. Arrival may precede departure at a stop (dwell).
 */
function plausibleTimes(arrival: number[], departure: number[]): boolean {
  const start = Math.min(arrival[0], departure[0]);
  let previous = start;
  for (let i = 0; i < arrival.length; i++) {
    if (Number.isNaN(arrival[i]) || Number.isNaN(departure[i])) return false;
    if (arrival[i] < previous || departure[i] < arrival[i]) return false;
    previous = departure[i];
  }
  return previous - start <= 65535;
}

export function compileTransit(plans: FeedPlan[], graph: StreetGraph, log: (m: string) => void): TransitOutput {
  // Global stop and route tables across feeds.
  const stopIndex = new Map<string, number>();
  const stopKeys: string[] = [];
  const stopOf = (feed: Feed, id: string) => {
    const key = `${feed.id}:${id}`;
    let index = stopIndex.get(key);
    if (index === undefined) {
      index = stopKeys.length;
      stopIndex.set(key, index);
      stopKeys.push(key);
    }
    return index;
  };
  const routeIndex = new Map<string, number>();
  const routes: RouteInfo[] = [];
  const routeOf = (plan: FeedPlan, id: string) => {
    const key = `${plan.feed.id}:${id}`;
    let index = routeIndex.get(key);
    if (index === undefined) {
      const route = plan.feed.routes.get(id);
      const type = route?.type ?? RouteType.BUS;
      index = routes.length;
      routeIndex.set(key, index);
      const shortName = route?.shortName || route?.longName || id;
      routes.push({
        id: key,
        shortName,
        longName: route?.longName ?? "",
        type,
        color: normalizeColor(route?.color ?? "", type === RouteType.BUS ? "#2563EB" : "#6B7280"),
        textColor: normalizeColor(route?.textColor ?? "", "#FFFFFF"),
        agency: plan.config.agencyLabel ?? plan.feed.agencies.get(route?.agency ?? "default") ?? plan.config.label,
        express: type === RouteType.BUS && EXPRESS_BUS.test(shortName) ? true : undefined,
      });
    }
    return index;
  };

  const days: DayProfile[] = ["weekday", "saturday", "sunday"];
  let skippedTrips = 0;
  const instancesByDay = new Map<DayProfile, Instance[]>();
  for (const day of days) instancesByDay.set(day, []);
  for (const plan of plans) {
    const { feed } = plan;
    for (const day of days) {
      const date = plan.dates[day];
      if (!date) continue;
      const today = activeServices(feed, date);
      const yesterday = activeServices(feed, previousDate(date));
      const out = instancesByDay.get(day)!;
      for (const [tripId, times] of feed.stopTimes) {
        const trip = feed.trips.get(tripId)!;
        const shifts: number[] = [];
        if (today.has(trip.service)) shifts.push(0);
        if (yesterday.has(trip.service) && times.arrival[times.arrival.length - 1] >= DAY_SECONDS) shifts.push(-DAY_SECONDS);
        if (!shifts.length || times.stops.length < 2) continue;
        const stops = times.stops.map((s) => stopOf(feed, s));
        const starts = feed.frequencies.get(tripId);
        const base = times.departure[0];
        const offsets = starts
          ? starts.flatMap((f) => {
              const list: number[] = [];
              for (let t = f.start; t < f.end; t += f.headway) list.push(t - base);
              return list;
            })
          : [0];
        if (!plausibleTimes(times.arrival, times.departure)) {
          skippedTrips++;
          continue;
        }
        for (const shift of shifts) {
          for (const offset of offsets) {
            const delta = shift + offset;
            out.push({
              feed,
              trip,
              stops,
              flags: times.flags,
              arrival: times.arrival.map((t) => t + delta),
              departure: times.departure.map((t) => t + delta),
            });
          }
        }
      }
    }
  }

  if (skippedTrips) log(`  skipped ${skippedTrips} trips with times that run backward or exceed 18 hours`);

  // Stop details and street links.
  const S = stopKeys.length;
  const feedsById = new Map(plans.map((p) => [p.feed.id, p] as const));
  const stopLon = new Int32Array(S);
  const stopLat = new Int32Array(S);
  const stopName = new Uint32Array(S);
  const stopStation = new Uint32Array(S);
  const linkA = new Uint32Array(S).fill(UNLINKED);
  const linkB = new Uint32Array(S).fill(UNLINKED);
  const linkDistA = new Float32Array(S);
  const linkDistB = new Float32Array(S);
  const accessSeconds = new Uint16Array(S);
  const stepFree = new Uint8Array(S);
  const names: string[] = [];
  const nameIndex = new Map<string, number>();
  const nameOf = (name: string) => {
    let i = nameIndex.get(name);
    if (i === undefined) {
      i = names.length;
      names.push(name);
      nameIndex.set(name, i);
    }
    return i;
  };
  const stations: StationInfo[] = [];
  const stationIndex = new Map<string, number>();
  const stopRouteTypes: Set<number>[] = Array.from({ length: S }, () => new Set());
  const stopRoutes: Set<number>[] = Array.from({ length: S }, () => new Set());
  for (const instances of instancesByDay.values()) {
    for (const instance of instances) {
      const plan = feedsById.get(instance.feed.id)!;
      const route = routeOf(plan, instance.trip.route);
      for (const s of instance.stops) {
        stopRouteTypes[s].add(routes[route].type);
        stopRoutes[s].add(route);
      }
    }
  }

  let linked = 0;
  for (let s = 0; s < S; s++) {
    const [feedId, ...rest] = stopKeys[s].split(":");
    const id = rest.join(":");
    const feed = feedsById.get(feedId)!.feed;
    const stop = feed.stops.get(id);
    if (!stop) throw new Error(`Stop ${stopKeys[s]} missing from stops.txt`);
    const parent = stop.parent ? feed.stops.get(stop.parent) : undefined;
    stopLon[s] = Math.round(stop.lon * 1e6);
    stopLat[s] = Math.round(stop.lat * 1e6);
    stopName[s] = nameOf(stop.name || parent?.name || id);
    const types = [...stopRouteTypes[s]];
    accessSeconds[s] = Math.max(0, ...types.map(accessSecondsFor));
    const wheelchair = stop.wheelchair || parent?.wheelchair || 0;
    stepFree[s] = types.every((t) => t === RouteType.BUS || t === RouteType.FERRY) || wheelchair === 1 ? 1 : 0;

    const stationKey = parent ? `${feedId}:${parent.id}` : stopKeys[s];
    let station = stationIndex.get(stationKey);
    if (station === undefined) {
      station = stations.length;
      stationIndex.set(stationKey, station);
      const anchor = parent ?? stop;
      stations.push({ name: anchor.name, lon: anchor.lon, lat: anchor.lat, routes: [] });
    }
    stopStation[s] = station;
    for (const r of stopRoutes[s]) if (!stations[station].routes.includes(r)) stations[station].routes.push(r);

    const snap = graph.snap(stop.lon, stop.lat, EdgeMode.WALK, 300);
    if (snap) {
      linked++;
      linkA[s] = snap.nodeA;
      linkB[s] = snap.nodeB;
      // The stop sits `offset` meters off the street; include that walk on both sides.
      linkDistA[s] = snap.distA + snap.offset;
      linkDistB[s] = snap.distB + snap.offset;
    }
  }
  log(`  ${S.toLocaleString()} stops (${linked.toLocaleString()} linked to streets), ${routes.length} routes, ${stations.length.toLocaleString()} stations`);

  // Timetables per day profile.
  const timetables: TransitOutput["timetables"] = {};
  const patternsPerStop: Set<string>[] = Array.from({ length: S }, () => new Set());
  for (const day of days) {
    const instances = instancesByDay.get(day)!;
    if (!instances.length) continue;
    const groups = new Map<string, Instance[]>();
    for (const instance of instances) {
      const plan = feedsById.get(instance.feed.id)!;
      const route = routeOf(plan, instance.trip.route);
      const key = `${route}|${instance.stops.join(",")}|${instance.flags.join("")}`;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = []));
      group.push(instance);
    }

    const patternRoute: number[] = [];
    const patternHeadsign: number[] = [];
    const patternStopOffsets: number[] = [0];
    const patternStops: number[] = [];
    const patternStopFlags: number[] = [];
    const patternTripOffsets: number[] = [0];
    const tripStart: number[] = [];
    const tripProfile: number[] = [];
    const profileOffsets: number[] = [0];
    const profileArrival: number[] = [];
    const profileDeparture: number[] = [];
    const profileIndex = new Map<string, number>();
    const ttNames: string[] = [""];
    const ttNameIndex = new Map<string, number>([["", 0]]);
    const ttName = (n: string) => {
      let i = ttNameIndex.get(n);
      if (i === undefined) {
        i = ttNames.length;
        ttNames.push(n);
        ttNameIndex.set(n, i);
      }
      return i;
    };

    for (const [key, group] of groups) {
      const route = Number(key.split("|")[0]);
      group.sort((a, b) => a.departure[0] - b.departure[0]);
      // Split into sub-patterns in which no trip overtakes another (FIFO), so binary
      // search over departures is valid at every position.
      const lanes: Instance[][] = [];
      for (const instance of group) {
        const lane = lanes.find((l) => {
          const last = l[l.length - 1];
          for (let i = 0; i < instance.stops.length; i++) {
            if (instance.departure[i] < last.departure[i] || instance.arrival[i] < last.arrival[i]) return false;
          }
          return true;
        });
        if (lane) lane.push(instance);
        else lanes.push([instance]);
      }
      for (const lane of lanes) {
        const first = lane[0];
        const patternId = patternRoute.length;
        patternRoute.push(route);
        const headsigns = new Map<string, number>();
        for (const i of lane) headsigns.set(i.trip.headsign, (headsigns.get(i.trip.headsign) ?? 0) + 1);
        const headsign = [...headsigns.entries()].sort((a, b) => b[1] - a[1])[0][0] || names[stopName[first.stops[first.stops.length - 1]]];
        patternHeadsign.push(ttName(headsign));
        for (let i = 0; i < first.stops.length; i++) {
          patternStops.push(first.stops[i]);
          patternStopFlags.push(first.flags[i]);
          patternsPerStop[first.stops[i]].add(`${day}:${patternId}`);
        }
        patternStopOffsets.push(patternStops.length);
        for (const instance of lane) {
          const start = Math.min(instance.arrival[0], instance.departure[0]);
          const arr = instance.arrival.map((t) => t - start);
          const dep = instance.departure.map((t) => t - start);
          const profileKey = `${arr.join(",")}/${dep.join(",")}`;
          let profile = profileIndex.get(profileKey);
          if (profile === undefined) {
            profile = profileOffsets.length - 1;
            profileIndex.set(profileKey, profile);
            profileArrival.push(...arr);
            profileDeparture.push(...dep);
            profileOffsets.push(profileArrival.length);
          }
          tripStart.push(start);
          tripProfile.push(profile);
        }
        patternTripOffsets.push(tripStart.length);
      }
    }

    const date = (() => {
      const counts = new Map<string, number>();
      for (const plan of plans) if (plan.dates[day]) counts.set(plan.dates[day]!, (counts.get(plan.dates[day]!) ?? 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    })();
    const bytes = encodeBundle(
      { day, date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, names: ttNames },
      {
        patternRoute: { data: Uint32Array.from(patternRoute) },
        patternHeadsign: { data: Uint32Array.from(patternHeadsign) },
        patternStopOffsets: { data: Uint32Array.from(patternStopOffsets), delta: true },
        patternStops: { data: Uint32Array.from(patternStops) },
        patternStopFlags: { data: Uint8Array.from(patternStopFlags) },
        patternTripOffsets: { data: Uint32Array.from(patternTripOffsets), delta: true },
        tripStart: { data: Int32Array.from(tripStart), delta: true },
        tripProfile: { data: Uint32Array.from(tripProfile) },
        profileOffsets: { data: Uint32Array.from(profileOffsets), delta: true },
        profileArrival: { data: Uint16Array.from(profileArrival) },
        profileDeparture: { data: Uint16Array.from(profileDeparture) },
      },
    );
    timetables[day] = { bytes, date, trips: tripStart.length, patterns: patternRoute.length };
    log(
      `  ${day} (${date}): ${tripStart.length.toLocaleString()} trips in ${patternRoute.length.toLocaleString()} patterns, ` +
        `${(profileOffsets.length - 1).toLocaleString()} running-time profiles, ${(bytes.byteLength / 1e6).toFixed(1)} MB`,
    );
  }

  // Walking transfers between nearby stops, computed on the street network.
  const transfers = new Map<number, Map<number, number>>();
  const addTransfer = (from: number, to: number, seconds: number) => {
    if (from === to) return;
    let targets = transfers.get(from);
    if (!targets) transfers.set(from, (targets = new Map()));
    const rounded = Math.ceil(seconds);
    if (rounded < (targets.get(to) ?? Infinity)) targets.set(to, rounded);
  };
  const walk = walkCosts(graph, DEFAULT_OPTIONS);
  const speed = DEFAULT_OPTIONS.walkSpeed;
  const boxes = new Float64Array(S * 4);
  for (let s = 0; s < S; s++) boxes.set([stopLon[s] / 1e6, stopLat[s] / 1e6, stopLon[s] / 1e6, stopLat[s] / 1e6], s * 4);
  const stopGrid = new GridIndex(boxes, graph.bounds, 0.003, 0.0025);
  const search = new StreetSearch(graph);
  const radiusLon = (MAX_TRANSFER_WALK * speed) / graph.ruler.kx;
  const radiusLat = (MAX_TRANSFER_WALK * speed) / graph.ruler.ky;
  for (let s = 0; s < S; s++) {
    if (linkA[s] === UNLINKED) continue;
    const seeds = [{ node: linkA[s], time: linkDistA[s] / speed, pred: -1 }];
    if (linkB[s] !== UNLINKED) seeds.push({ node: linkB[s], time: linkDistB[s] / speed, pred: -1 });
    search.run(seeds, walk, MAX_TRANSFER_WALK);
    const lon = stopLon[s] / 1e6;
    const lat = stopLat[s] / 1e6;
    stopGrid.query(lon - radiusLon, lat - radiusLat, lon + radiusLon, lat + radiusLat, (t) => {
      if (t === s || linkA[t] === UNLINKED) return;
      const viaA = search.time[linkA[t]] + linkDistA[t] / speed;
      const viaB = linkB[t] === UNLINKED ? Infinity : search.time[linkB[t]] + linkDistB[t] / speed;
      const street = Math.min(viaA, viaB);
      if (street > MAX_TRANSFER_WALK) return;
      addTransfer(s, t, accessSeconds[s] + street + accessSeconds[t]);
    });
  }
  // Published in-station transfers (e.g. subway complexes), expanded from parent stations.
  for (const plan of plans) {
    const children = new Map<string, number[]>();
    for (const [key, index] of stopIndex) {
      const [feedId, ...rest] = key.split(":");
      if (feedId !== plan.feed.id) continue;
      const stop = plan.feed.stops.get(rest.join(":"))!;
      const parent = stop.parent || stop.id;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(index);
      if (parent !== stop.id) {
        if (!children.has(stop.id)) children.set(stop.id, []);
        children.get(stop.id)!.push(index);
      }
    }
    for (const t of plan.feed.transfers) {
      if (t.type === 3) continue;
      const from = children.get(t.from) ?? [];
      const to = children.get(t.to) ?? [];
      for (const a of from) for (const b of to) addTransfer(a, b, Math.max(t.seconds, 60));
    }
  }

  // Keep only the nearest stop of each pattern from every origin stop.
  const transferOffsets = new Uint32Array(S + 1);
  const transferTarget: number[] = [];
  const transferSeconds: number[] = [];
  for (let s = 0; s < S; s++) {
    const targets = transfers.get(s);
    if (targets) {
      const best = new Map<string, { stop: number; seconds: number }>();
      for (const [t, seconds] of targets) {
        for (const pattern of patternsPerStop[t]) {
          const current = best.get(pattern);
          if (!current || seconds < current.seconds) best.set(pattern, { stop: t, seconds });
        }
      }
      const kept = new Map<number, number>();
      for (const { stop, seconds } of best.values()) kept.set(stop, seconds);
      for (const [t, seconds] of [...kept.entries()].sort((a, b) => a[0] - b[0])) {
        transferTarget.push(t);
        transferSeconds.push(Math.min(65535, seconds));
      }
    }
    transferOffsets[s + 1] = transferTarget.length;
  }
  log(`  ${transferTarget.length.toLocaleString()} walking transfers after pruning`);

  const stopsBytes = encodeBundle(
    { names, routes, stations },
    {
      stopLon: { data: stopLon, delta: true },
      stopLat: { data: stopLat, delta: true },
      stopName: { data: stopName },
      stopStation: { data: stopStation },
      linkA: { data: linkA },
      linkB: { data: linkB },
      linkDistA: { data: linkDistA },
      linkDistB: { data: linkDistB },
      accessSeconds: { data: accessSeconds },
      stepFree: { data: stepFree },
      transferOffsets: { data: transferOffsets, delta: true },
      transferTarget: { data: Uint32Array.from(transferTarget) },
      transferSeconds: { data: Uint16Array.from(transferSeconds) },
    },
  );

  // Display layers: one representative shape per route and direction.
  const shapeVotes = new Map<string, Map<string, number>>();
  const fallbackStops = new Map<string, number[]>();
  for (const instance of instancesByDay.get("weekday") ?? []) {
    const plan = feedsById.get(instance.feed.id)!;
    const route = routeOf(plan, instance.trip.route);
    const key = `${route}|${instance.trip.direction}`;
    const shapeKey = instance.trip.shape ? `${instance.feed.id}:${instance.trip.shape}` : "";
    let votes = shapeVotes.get(key);
    if (!votes) shapeVotes.set(key, (votes = new Map()));
    votes.set(shapeKey, (votes.get(shapeKey) ?? 0) + 1);
    if (!fallbackStops.has(key) || instance.stops.length > fallbackStops.get(key)!.length) fallbackStops.set(key, instance.stops);
  }
  const routeLines: GeoJsonFeatureCollection = { type: "FeatureCollection", features: [] };
  for (const [key, votes] of shapeVotes) {
    const route = routes[Number(key.split("|")[0])];
    const [shapeKey] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    let points: [number, number][] | undefined;
    if (shapeKey) {
      const [feedId, ...rest] = shapeKey.split(":");
      points = feedsById.get(feedId)?.feed.shapes.get(rest.join(":"));
    }
    points ??= fallbackStops.get(key)!.map((s) => [stopLon[s] / 1e6, stopLat[s] / 1e6]);
    const simplified = simplifyLine(points, 3 / 111000).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
    routeLines.features.push({
      type: "Feature",
      properties: { route: routeIndex.get(route.id), type: route.type, color: route.color, name: route.shortName },
      geometry: { type: "LineString", coordinates: simplified },
    });
  }
  const stationFeatures: GeoJsonFeatureCollection = {
    type: "FeatureCollection",
    features: stations
      .map((station, i) => ({ station, i }))
      .filter(({ station }) => station.routes.some((r) => routes[r].type !== RouteType.BUS))
      .map(({ station, i }) => ({
        type: "Feature" as const,
        properties: {
          station: i,
          name: station.name,
          routes: station.routes.filter((r) => routes[r].type !== RouteType.BUS).join(","),
          type: Math.min(...station.routes.map((r) => routes[r].type)),
        },
        geometry: { type: "Point", coordinates: [Math.round(station.lon * 1e6) / 1e6, Math.round(station.lat * 1e6) / 1e6] },
      })),
  };

  return {
    stopsBytes,
    timetables,
    routeLines,
    stations: stationFeatures,
    stats: { stops: S, linked, routes: routes.length, transfers: transferTarget.length },
  };
}
