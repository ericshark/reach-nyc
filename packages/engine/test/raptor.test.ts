import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BOARD_SLACK, INF_TIME, Raptor } from "../src/index.ts";
import { buildTransit, type TestTrip } from "./helpers.ts";

/**
 * Reference earliest-arrival search by fixpoint iteration over every trip. It models the
 * same rules as RAPTOR: no slack when boarding straight from the access walk, BOARD_SLACK
 * after any ride (walking on from the access stops counts as access), and one walking
 * transfer after the access walk or a ride.
 * Transfers are transitively closed, as precomputed footpaths approximate in production.
 */
function bruteForce(
  stopCount: number,
  routes: TestTrip[][],
  transfers: [number, number, number][],
  access: Map<number, number>,
  maxArrival: number,
): number[] {
  const accessArrival = Array.from({ length: stopCount }, (_, s) => access.get(s) ?? Infinity);
  // Walking on from the access stops is still part of the access journey (no slack).
  for (const [from, to, seconds] of transfers) {
    const t = (access.get(from) ?? Infinity) + seconds;
    if (t <= maxArrival && t < accessArrival[to]) accessArrival[to] = t;
  }
  const ride = new Array(stopCount).fill(Infinity);
  const walked = new Array(stopCount).fill(Infinity);
  let changed = true;
  while (changed) {
    changed = false;
    for (const trips of routes) {
      for (const trip of trips) {
        for (let i = 0; i < trip.stops.length; i++) {
          const s = trip.stops[i];
          const ready = Math.min(accessArrival[s], ride[s] + BOARD_SLACK, walked[s] + BOARD_SLACK);
          if (ready > trip.times[i]) continue;
          for (let j = i + 1; j < trip.stops.length; j++) {
            const t = trip.times[j];
            if (t <= maxArrival && t < ride[trip.stops[j]]) {
              ride[trip.stops[j]] = t;
              changed = true;
            }
          }
        }
      }
    }
    for (const [from, to, seconds] of transfers) {
      const t = ride[from] + seconds;
      if (t <= maxArrival && t < walked[to]) {
        walked[to] = t;
        changed = true;
      }
    }
  }
  return accessArrival.map((a, s) => Math.min(a, ride[s], walked[s]));
}

const tripArbitrary = (stopCount: number) =>
  fc
    .record({
      stops: fc.uniqueArray(fc.integer({ min: 0, max: stopCount - 1 }), { minLength: 2, maxLength: Math.min(5, stopCount) }),
      start: fc.integer({ min: 0, max: 3600 }),
      hops: fc.array(fc.integer({ min: 30, max: 600 }), { minLength: 4, maxLength: 4 }),
      runs: fc.array(fc.integer({ min: 0, max: 1800 }), { minLength: 1, maxLength: 4 }),
    })
    .map(({ stops, start, hops, runs }) => {
      const offsets = [0];
      for (let i = 1; i < stops.length; i++) offsets.push(offsets[i - 1] + hops[i - 1]);
      return runs.map((delay) => ({ stops, times: offsets.map((o) => start + delay + o) }));
    });

describe("RAPTOR", () => {
  it("finds a direct ride and a transfer", () => {
    const { stops, timetable } = buildTransit(4, [
      [{ stops: [0, 1, 2], times: [100, 200, 300] }],
      [{ stops: [2, 3], times: [400, 500] }],
    ]);
    const raptor = new Raptor(stops, timetable, 4);
    raptor.run([{ stop: 0, arrival: 50 }], 10_000);
    expect(raptor.best[2]).toBe(300);
    expect(raptor.best[3]).toBe(500);
    expect(raptor.bestRound[3]).toBe(2);
  });

  it("misses a connection that needs less than the boarding slack", () => {
    const { stops, timetable } = buildTransit(3, [
      [{ stops: [0, 1], times: [100, 200] }],
      [{ stops: [1, 2], times: [200 + BOARD_SLACK - 1, 400] }],
    ]);
    const raptor = new Raptor(stops, timetable, 4);
    raptor.run([{ stop: 0, arrival: 0 }], 10_000);
    expect(raptor.best[2]).toBe(INF_TIME);
  });

  it("respects the arrival limit and the ride limit", () => {
    const { stops, timetable } = buildTransit(4, [
      [{ stops: [0, 1], times: [0, 100] }],
      [{ stops: [1, 2], times: [200, 300] }],
      [{ stops: [2, 3], times: [400, 500] }],
    ]);
    const limited = new Raptor(stops, timetable, 2);
    limited.run([{ stop: 0, arrival: 0 }], 10_000);
    expect(limited.best[2]).toBe(300);
    expect(limited.best[3]).toBe(INF_TIME);
    const capped = new Raptor(stops, timetable, 5);
    capped.run([{ stop: 0, arrival: 0 }], 350);
    expect(capped.best[3]).toBe(INF_TIME);
  });

  it("matches a brute-force search on random timetables", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 7 }).chain((stopCount) =>
          fc.record({
            stopCount: fc.constant(stopCount),
            routes: fc.array(tripArbitrary(stopCount), { minLength: 1, maxLength: 5 }),
            transfers: fc.array(
              fc.tuple(fc.integer({ min: 0, max: stopCount - 1 }), fc.integer({ min: 0, max: stopCount - 1 }), fc.integer({ min: 30, max: 400 })),
              { maxLength: 6 },
            ),
            origin: fc.integer({ min: 0, max: stopCount - 1 }),
            departure: fc.integer({ min: 0, max: 3000 }),
          }),
        ),
        ({ stopCount, routes, transfers, origin, departure }) => {
          const unique = new Map<string, [number, number, number]>();
          for (const [a, b, w] of transfers) {
            if (a === b) continue;
            const key = `${a}-${b}`;
            if (!unique.has(key) || unique.get(key)![2] > w) unique.set(key, [a, b, w]);
          }
          // Floyd–Warshall closure: a walk A→B→C is also offered as a direct transfer A→C.
          const walk = Array.from({ length: stopCount }, () => new Array(stopCount).fill(Infinity));
          for (const [a, b, w] of unique.values()) walk[a][b] = Math.min(walk[a][b], w);
          for (let m = 0; m < stopCount; m++)
            for (let a = 0; a < stopCount; a++)
              for (let b = 0; b < stopCount; b++) if (walk[a][m] + walk[m][b] < walk[a][b]) walk[a][b] = walk[a][m] + walk[m][b];
          const transferList: [number, number, number][] = [];
          for (let a = 0; a < stopCount; a++)
            for (let b = 0; b < stopCount; b++) if (a !== b && walk[a][b] < Infinity) transferList.push([a, b, walk[a][b]]);
          const { stops, timetable } = buildTransit(stopCount, routes, transferList);
          const raptor = new Raptor(stops, timetable, 12);
          const maxArrival = departure + 7200;
          raptor.run([{ stop: origin, arrival: departure }], maxArrival);
          const expected = bruteForce(stopCount, routes, transferList, new Map([[origin, departure]]), maxArrival);
          for (let s = 0; s < stopCount; s++) {
            const actual = raptor.best[s] === INF_TIME ? Infinity : raptor.best[s];
            expect(actual).toBe(expected[s]);
          }
        },
      ),
      { numRuns: 400 },
    );
  });
});
