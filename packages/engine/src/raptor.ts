import { StopFlag, type StopTable, type Timetable } from "./transit.ts";

export const INF_TIME = 0x7fffffff;

export const ParentKind = {
  NONE: 0,
  ACCESS: 1,
  RIDE: 2,
  TRANSFER: 3,
} as const;

/**
 * Seconds a rider needs between alighting one vehicle and boarding another at the same stop.
 * GTFS times are whole minutes, so this also absorbs rounding in published schedules.
 */
export const BOARD_SLACK = 60;

export interface AccessStop {
  stop: number;
  /** Absolute seconds since service-day midnight when the rider is ready to board. */
  arrival: number;
}

/**
 * RAPTOR (Delling, Pajor & Werneck, 2012): round k finds the earliest arrival at every
 * stop using at most k vehicles. One-to-all, with per-round parents kept so any journey
 * can be reconstructed for the itinerary shown on hover.
 */
export class Raptor {
  readonly stops: StopTable;
  readonly timetable: Timetable;
  readonly rounds: number;
  readonly arrival: Int32Array;
  readonly best: Int32Array;
  readonly bestRound: Uint8Array;
  readonly parentKind: Uint8Array;
  /** RIDE: trip index. TRANSFER: the stop walked from. */
  readonly parentRef: Int32Array;
  readonly parentBoard: Uint16Array;
  readonly parentAlight: Uint16Array;
  private readonly marked: Uint8Array;
  private readonly markedList: Uint32Array;
  private markedCount = 0;
  private readonly queuePosition: Int32Array;
  private readonly queueList: Uint32Array;

  constructor(stops: StopTable, timetable: Timetable, maxRides: number) {
    this.stops = stops;
    this.timetable = timetable;
    this.rounds = maxRides + 1;
    const size = this.rounds * stops.count;
    this.arrival = new Int32Array(size);
    this.best = new Int32Array(stops.count);
    this.bestRound = new Uint8Array(stops.count);
    this.parentKind = new Uint8Array(size);
    this.parentRef = new Int32Array(size);
    this.parentBoard = new Uint16Array(size);
    this.parentAlight = new Uint16Array(size);
    this.marked = new Uint8Array(stops.count);
    this.markedList = new Uint32Array(stops.count);
    this.queuePosition = new Int32Array(timetable.patternCount).fill(-1);
    this.queueList = new Uint32Array(timetable.patternCount);
  }

  private mark(stop: number): void {
    if (!this.marked[stop]) {
      this.marked[stop] = 1;
      this.markedList[this.markedCount++] = stop;
    }
  }

  run(access: AccessStop[], maxArrival: number): void {
    const S = this.stops.count;
    const tt = this.timetable;
    const { arrival, best, bestRound, parentKind, parentRef, parentBoard, parentAlight } = this;
    arrival.fill(INF_TIME);
    best.fill(INF_TIME);
    parentKind.fill(ParentKind.NONE);
    this.marked.fill(0);
    this.markedCount = 0;

    for (const { stop, arrival: time } of access) {
      if (time < best[stop] && time <= maxArrival) {
        arrival[stop] = time;
        best[stop] = time;
        bestRound[stop] = 0;
        parentKind[stop] = ParentKind.ACCESS;
        this.mark(stop);
      }
    }

    // Footpaths from access stops let the access walk continue to stops just beyond it.
    this.relaxTransfers(0, maxArrival);

    for (let k = 1; k < this.rounds && this.markedCount > 0; k++) {
      const base = k * S;
      const previousBase = (k - 1) * S;
      const slack = k > 1 ? BOARD_SLACK : 0;

      let queued = 0;
      for (let m = 0; m < this.markedCount; m++) {
        const stop = this.markedList[m];
        this.marked[stop] = 0;
        for (let j = tt.stopPatternOffsets[stop]; j < tt.stopPatternOffsets[stop + 1]; j++) {
          const pattern = tt.stopPatterns[j];
          const position = tt.stopPatternPositions[j];
          const current = this.queuePosition[pattern];
          if (current === -1) {
            this.queuePosition[pattern] = position;
            this.queueList[queued++] = pattern;
          } else if (position < current) {
            this.queuePosition[pattern] = position;
          }
        }
      }
      this.markedCount = 0;

      for (let q = 0; q < queued; q++) {
        const pattern = this.queueList[q];
        const startPosition = this.queuePosition[pattern];
        this.queuePosition[pattern] = -1;
        const stopOffset = tt.patternStopOffsets[pattern];
        const length = tt.patternStopOffsets[pattern + 1] - stopOffset;
        let trip = -1;
        let boardPosition = 0;
        for (let i = startPosition; i < length; i++) {
          const stop = tt.patternStops[stopOffset + i];
          const flags = tt.patternStopFlags[stopOffset + i];
          if (trip !== -1 && !(flags & StopFlag.NO_DROP_OFF)) {
            const time = tt.arrival(trip, i);
            if (time < best[stop] && time <= maxArrival) {
              arrival[base + stop] = time;
              best[stop] = time;
              bestRound[stop] = k;
              parentKind[base + stop] = ParentKind.RIDE;
              parentRef[base + stop] = trip;
              parentBoard[base + stop] = boardPosition;
              parentAlight[base + stop] = i;
              this.mark(stop);
            }
          }
          const previous = arrival[previousBase + stop];
          if (previous !== INF_TIME && !(flags & StopFlag.NO_PICKUP)) {
            const ready = previous + slack;
            if (trip === -1 || ready <= tt.departure(trip, i)) {
              const earlier = tt.earliestTrip(pattern, i, ready, trip === -1 ? undefined : trip + 1);
              if (earlier !== -1 && (trip === -1 || earlier < trip)) {
                trip = earlier;
                boardPosition = i;
              }
            }
          }
        }
      }

      this.relaxTransfers(k, maxArrival);
    }
  }

  /** Walks from every stop improved in round `k` (the marked list) to its transfer targets. */
  private relaxTransfers(k: number, maxArrival: number): void {
    const S = this.stops.count;
    const base = k * S;
    const { arrival, best, bestRound, parentKind, parentRef } = this;
    const { transferOffsets, transferTarget, transferSeconds } = this.stops;
    const improved = this.markedCount;
    for (let m = 0; m < improved; m++) {
      const stop = this.markedList[m];
      const from = arrival[base + stop];
      for (let j = transferOffsets[stop]; j < transferOffsets[stop + 1]; j++) {
        const target = transferTarget[j];
        const time = from + transferSeconds[j];
        if (time < best[target] && time <= maxArrival) {
          arrival[base + target] = time;
          best[target] = time;
          bestRound[target] = k;
          parentKind[base + target] = ParentKind.TRANSFER;
          parentRef[base + target] = stop;
          this.mark(target);
        }
      }
    }
  }

  /** Copies the state needed to reconstruct journeys after the next run overwrites it. */
  snapshot(): RaptorSnapshot {
    return {
      rounds: this.rounds,
      stopCount: this.stops.count,
      arrival: this.arrival.slice(),
      best: this.best.slice(),
      bestRound: this.bestRound.slice(),
      parentKind: this.parentKind.slice(),
      parentRef: this.parentRef.slice(),
      parentBoard: this.parentBoard.slice(),
      parentAlight: this.parentAlight.slice(),
    };
  }
}

export interface RaptorSnapshot {
  rounds: number;
  stopCount: number;
  arrival: Int32Array;
  best: Int32Array;
  bestRound: Uint8Array;
  parentKind: Uint8Array;
  parentRef: Int32Array;
  parentBoard: Uint16Array;
  parentAlight: Uint16Array;
}
