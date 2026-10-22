import { Bundle } from "./bundle.ts";
import type { DayProfile } from "./modes.ts";

export const UNLINKED = 0xffffffff;

/** GTFS route_type values Reach distinguishes in the interface. */
export const RouteType = {
  TRAM: 0,
  SUBWAY: 1,
  RAIL: 2,
  BUS: 3,
  FERRY: 4,
  CABLE: 5,
  AERIAL: 6,
  FUNICULAR: 7,
} as const;

/** Per pattern-stop flags from GTFS pickup_type / drop_off_type. */
export const StopFlag = {
  NO_PICKUP: 1,
  NO_DROP_OFF: 2,
} as const;

export interface RouteInfo {
  id: string;
  shortName: string;
  longName: string;
  type: number;
  color: string;
  textColor: string;
  agency: string;
  /** Express or premium-fare service, shown with a note. */
  express?: boolean;
}

export interface StationInfo {
  name: string;
  lon: number;
  lat: number;
  /** Indices into routes serving the station on any day profile. */
  routes: number[];
}

export interface StopsMeta {
  names: string[];
  routes: RouteInfo[];
  stations: StationInfo[];
}

/** Stops, their links to the street graph, and walking transfers. Shared by all day profiles. */
export class StopTable {
  readonly count: number;
  readonly lon: Int32Array;
  readonly lat: Int32Array;
  readonly name: Uint32Array;
  readonly station: Uint32Array;
  /** Street nodes on either end of the segment the stop is linked to (UNLINKED if none). */
  readonly linkA: Uint32Array;
  readonly linkB: Uint32Array;
  /** Walking meters from the stop to linkA / linkB along the street. */
  readonly linkDistA: Float32Array;
  readonly linkDistB: Float32Array;
  /** Seconds to get between the street and the vehicle (stairs, platforms, boarding). */
  readonly accessSeconds: Uint16Array;
  /** Whether the stop is step-free; unknown counts as not step-free. */
  readonly stepFree: Uint8Array;
  readonly transferOffsets: Uint32Array;
  readonly transferTarget: Uint32Array;
  readonly transferSeconds: Uint16Array;
  readonly meta: StopsMeta;

  constructor(bundle: Bundle<StopsMeta>) {
    this.lon = bundle.i32("stopLon");
    this.lat = bundle.i32("stopLat");
    this.name = bundle.u32("stopName");
    this.station = bundle.u32("stopStation");
    this.linkA = bundle.u32("linkA");
    this.linkB = bundle.u32("linkB");
    this.linkDistA = bundle.f32("linkDistA");
    this.linkDistB = bundle.f32("linkDistB");
    this.accessSeconds = bundle.u16("accessSeconds");
    this.stepFree = bundle.u8("stepFree");
    this.transferOffsets = bundle.u32("transferOffsets");
    this.transferTarget = bundle.u32("transferTarget");
    this.transferSeconds = bundle.u16("transferSeconds");
    this.count = this.lon.length;
    this.meta = bundle.meta;
  }

  stopName(stop: number): string {
    return this.meta.names[this.name[stop]] ?? "";
  }
}

export interface TimetableMeta {
  day: DayProfile;
  /** The calendar date whose service this timetable represents (YYYY-MM-DD). */
  date: string;
  names: string[];
}

/**
 * Trips for one service day, grouped into patterns (one route, one exact stop sequence).
 * Trips in a pattern never overtake each other, so binary search finds the earliest
 * catchable trip at any position. Trips that share running times share one "profile".
 * Times are seconds since midnight of the service day; trips continuing from the previous
 * service day appear with negative start times.
 */
export class Timetable {
  readonly day: DayProfile;
  readonly date: string;
  readonly patternCount: number;
  readonly patternRoute: Uint32Array;
  readonly patternHeadsign: Uint32Array;
  readonly patternStopOffsets: Uint32Array;
  readonly patternStops: Uint32Array;
  readonly patternStopFlags: Uint8Array;
  readonly patternTripOffsets: Uint32Array;
  readonly tripStart: Int32Array;
  readonly tripProfile: Uint32Array;
  readonly tripPattern: Uint32Array;
  readonly profileOffsets: Uint32Array;
  readonly profileArrival: Uint16Array;
  readonly profileDeparture: Uint16Array;
  /** Per stop: the patterns serving it and the stop's position in each. */
  readonly stopPatternOffsets: Uint32Array;
  readonly stopPatterns: Uint32Array;
  readonly stopPatternPositions: Uint16Array;
  readonly names: string[];

  constructor(bundle: Bundle<TimetableMeta>, stopCount: number) {
    this.day = bundle.meta.day;
    this.date = bundle.meta.date;
    this.names = bundle.meta.names;
    this.patternRoute = bundle.u32("patternRoute");
    this.patternHeadsign = bundle.u32("patternHeadsign");
    this.patternStopOffsets = bundle.u32("patternStopOffsets");
    this.patternStops = bundle.u32("patternStops");
    this.patternStopFlags = bundle.u8("patternStopFlags");
    this.patternTripOffsets = bundle.u32("patternTripOffsets");
    this.tripStart = bundle.i32("tripStart");
    this.tripProfile = bundle.u32("tripProfile");
    this.profileOffsets = bundle.u32("profileOffsets");
    this.profileArrival = bundle.u16("profileArrival");
    this.profileDeparture = bundle.u16("profileDeparture");
    this.patternCount = this.patternRoute.length;

    this.tripPattern = new Uint32Array(this.tripStart.length);
    for (let p = 0; p < this.patternCount; p++) {
      this.tripPattern.fill(p, this.patternTripOffsets[p], this.patternTripOffsets[p + 1]);
    }

    const counts = new Uint32Array(stopCount + 1);
    for (const stop of this.patternStops) counts[stop + 1]++;
    for (let s = 0; s < stopCount; s++) counts[s + 1] += counts[s];
    const cursor = counts.slice(0, stopCount);
    this.stopPatterns = new Uint32Array(this.patternStops.length);
    this.stopPatternPositions = new Uint16Array(this.patternStops.length);
    for (let p = 0; p < this.patternCount; p++) {
      const start = this.patternStopOffsets[p];
      for (let k = start; k < this.patternStopOffsets[p + 1]; k++) {
        const slot = cursor[this.patternStops[k]]++;
        this.stopPatterns[slot] = p;
        this.stopPatternPositions[slot] = k - start;
      }
    }
    this.stopPatternOffsets = counts;
  }

  departure(trip: number, position: number): number {
    return (
      this.tripStart[trip] +
      this.profileDeparture[this.profileOffsets[this.tripProfile[trip]] + position]
    );
  }

  arrival(trip: number, position: number): number {
    return (
      this.tripStart[trip] +
      this.profileArrival[this.profileOffsets[this.tripProfile[trip]] + position]
    );
  }

  /** Earliest trip of `pattern` departing `position` at or after `time`, or -1. */
  earliestTrip(pattern: number, position: number, time: number, before?: number): number {
    let lo = this.patternTripOffsets[pattern];
    const end = before ?? this.patternTripOffsets[pattern + 1];
    let hi = end;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.departure(mid, position) < time) lo = mid + 1;
      else hi = mid;
    }
    return lo < end ? lo : -1;
  }

  patternLength(pattern: number): number {
    return this.patternStopOffsets[pattern + 1] - this.patternStopOffsets[pattern];
  }

  stopAt(pattern: number, position: number): number {
    return this.patternStops[this.patternStopOffsets[pattern] + position];
  }
}
