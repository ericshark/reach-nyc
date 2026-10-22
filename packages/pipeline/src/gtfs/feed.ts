import { parseTime, readZipCsv } from "./zip.ts";

export interface GtfsRoute {
  id: string;
  agency: string;
  shortName: string;
  longName: string;
  type: number;
  color: string;
  textColor: string;
}

export interface GtfsStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  parent: string;
  locationType: number;
  wheelchair: number;
}

export interface GtfsTrip {
  id: string;
  route: string;
  service: string;
  headsign: string;
  shape: string;
  direction: string;
}

export interface StopTimes {
  stops: string[];
  arrival: number[];
  departure: number[];
  sequence: number[];
  /** Bit 1: no pickup; bit 2: no drop-off. */
  flags: number[];
}

export interface Frequency {
  start: number;
  end: number;
  headway: number;
}

export interface Feed {
  id: string;
  agencies: Map<string, string>;
  routes: Map<string, GtfsRoute>;
  stops: Map<string, GtfsStop>;
  trips: Map<string, GtfsTrip>;
  calendar: Map<string, { days: boolean[]; start: string; end: string }>;
  exceptions: Map<string, Map<string, number>>;
  transfers: { from: string; to: string; type: number; seconds: number }[];
  frequencies: Map<string, Frequency[]>;
  stopTimes: Map<string, StopTimes>;
  shapes: Map<string, [number, number][]>;
  feedEnd: string | null;
}

/** Day of week (0 = Monday … 6 = Sunday) for a YYYYMMDD date. */
export function weekday(date: string): number {
  const d = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))));
  return (d.getUTCDay() + 6) % 7;
}

export function activeServices(feed: Feed, date: string): Set<string> {
  const active = new Set<string>();
  const day = weekday(date);
  for (const [id, entry] of feed.calendar) {
    if (entry.days[day] && entry.start <= date && date <= entry.end) active.add(id);
  }
  for (const [id, dates] of feed.exceptions) {
    const type = dates.get(date);
    if (type === 1) active.add(id);
    else if (type === 2) active.delete(id);
  }
  return active;
}

/** Reads the small GTFS tables (everything except stop_times and shapes). */
export function readFeedMeta(id: string, zipPath: string): Feed {
  const feed: Feed = {
    id,
    agencies: new Map(),
    routes: new Map(),
    stops: new Map(),
    trips: new Map(),
    calendar: new Map(),
    exceptions: new Map(),
    transfers: [],
    frequencies: new Map(),
    stopTimes: new Map(),
    shapes: new Map(),
    feedEnd: null,
  };

  readZipCsv(zipPath, {
    "agency.txt": (row) => feed.agencies.set(row("agency_id") || "default", row("agency_name")),
    "routes.txt": (row) =>
      feed.routes.set(row("route_id"), {
        id: row("route_id"),
        agency: row("agency_id") || "default",
        shortName: row("route_short_name"),
        longName: row("route_long_name"),
        type: Number(row("route_type")),
        color: row("route_color"),
        textColor: row("route_text_color"),
      }),
    "stops.txt": (row) =>
      feed.stops.set(row("stop_id"), {
        id: row("stop_id"),
        name: row("stop_name"),
        lat: Number(row("stop_lat")),
        lon: Number(row("stop_lon")),
        parent: row("parent_station"),
        locationType: Number(row("location_type") || 0),
        wheelchair: Number(row("wheelchair_boarding") || 0),
      }),
    "trips.txt": (row) =>
      feed.trips.set(row("trip_id"), {
        id: row("trip_id"),
        route: row("route_id"),
        service: row("service_id"),
        headsign: row("trip_headsign"),
        shape: row("shape_id"),
        direction: row("direction_id"),
      }),
    "calendar.txt": (row) =>
      feed.calendar.set(row("service_id"), {
        days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((d) => row(d) === "1"),
        start: row("start_date"),
        end: row("end_date"),
      }),
    "calendar_dates.txt": (row) => {
      const service = row("service_id");
      let dates = feed.exceptions.get(service);
      if (!dates) feed.exceptions.set(service, (dates = new Map()));
      dates.set(row("date"), Number(row("exception_type")));
    },
    "transfers.txt": (row) =>
      feed.transfers.push({
        from: row("from_stop_id"),
        to: row("to_stop_id"),
        type: Number(row("transfer_type") || 0),
        seconds: Number(row("min_transfer_time") || 0),
      }),
    "frequencies.txt": (row) => {
      const trip = row("trip_id");
      let list = feed.frequencies.get(trip);
      if (!list) feed.frequencies.set(trip, (list = []));
      list.push({ start: parseTime(row("start_time")), end: parseTime(row("end_time")), headway: Number(row("headway_secs")) });
    },
    "feed_info.txt": (row) => {
      feed.feedEnd = row("feed_end_date") || null;
    },
  });

  return feed;
}

/**
 * Streams stop_times and shapes for trips whose service is in `services` (the services
 * running on the representative dates); everything else is skipped while reading.
 */
export function readFeedTimes(feed: Feed, zipPath: string, services: Set<string>): void {
  const wantedTrips = new Set<string>();
  for (const trip of feed.trips.values()) if (services.has(trip.service)) wantedTrips.add(trip.id);
  const wantedShapes = new Set<string>();
  for (const id of wantedTrips) {
    const shape = feed.trips.get(id)!.shape;
    if (shape) wantedShapes.add(shape);
  }

  const shapeRows = new Map<string, { sequence: number[]; points: [number, number][] }>();
  readZipCsv(zipPath, {
    "stop_times.txt": (row) => {
      const tripId = row("trip_id");
      if (!wantedTrips.has(tripId)) return;
      let times = feed.stopTimes.get(tripId);
      if (!times) {
        times = { stops: [], arrival: [], departure: [], sequence: [], flags: [] };
        feed.stopTimes.set(tripId, times);
      }
      const arrival = parseTime(row("arrival_time"));
      const departure = parseTime(row("departure_time"));
      times.stops.push(row("stop_id"));
      times.arrival.push(Number.isNaN(arrival) ? departure : arrival);
      times.departure.push(Number.isNaN(departure) ? arrival : departure);
      times.sequence.push(Number(row("stop_sequence")));
      times.flags.push((row("pickup_type") === "1" ? 1 : 0) | (row("drop_off_type") === "1" ? 2 : 0));
    },
    "shapes.txt": (row) => {
      const shape = row("shape_id");
      if (!wantedShapes.has(shape)) return;
      let rows = shapeRows.get(shape);
      if (!rows) shapeRows.set(shape, (rows = { sequence: [], points: [] }));
      rows.points.push([Number(row("shape_pt_lon")), Number(row("shape_pt_lat"))]);
      rows.sequence.push(Number(row("shape_pt_sequence")));
    },
  });

  for (const times of feed.stopTimes.values()) sortAndInterpolate(times);
  for (const [shape, rows] of shapeRows) {
    const order = rows.points.map((_, i) => i).sort((a, b) => rows.sequence[a] - rows.sequence[b]);
    feed.shapes.set(shape, order.map((i) => rows.points[i]));
  }
}

/** Orders stop_times by stop_sequence and fills blank times between timepoints linearly. */
function sortAndInterpolate(times: StopTimes): void {
  const order = times.sequence.map((_, i) => i).sort((a, b) => times.sequence[a] - times.sequence[b]);
  const pick = <T>(values: T[]) => order.map((i) => values[i]);
  times.stops = pick(times.stops);
  times.arrival = pick(times.arrival);
  times.departure = pick(times.departure);
  times.sequence = pick(times.sequence);
  times.flags = pick(times.flags);
  const n = times.arrival.length;
  let previous = -1;
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(times.arrival[i])) continue;
    if (previous >= 0 && i - previous > 1) {
      const t0 = times.departure[previous];
      const t1 = times.arrival[i];
      for (let k = previous + 1; k < i; k++) {
        const t = Math.round(t0 + ((t1 - t0) * (k - previous)) / (i - previous));
        times.arrival[k] = t;
        times.departure[k] = t;
      }
    }
    previous = i;
  }
}
