import { describe, expect, it } from "vitest";
import {
  Bundle,
  DEFAULT_OPTIONS,
  EdgeMode,
  MinHeap,
  Router,
  StreetSearch,
  carCosts,
  encodeBundle,
  fieldContours,
  journeyTo,
  maybeGunzip,
  rasterize,
  reachableArea,
  sampleGrid,
  walkCosts,
} from "../src/index.ts";
import { buildGraph, gridGraph, latOf, lonOf } from "./helpers.ts";
import { gzipSync } from "node:zlib";

describe("bundle", () => {
  it("round-trips typed arrays with delta encoding", async () => {
    const values = Int32Array.from([5, 9, -3, 2_000_000_000, -2_000_000_000, 7]);
    const bytes = encodeBundle({ hello: "world" }, { a: { data: values, delta: true }, b: { data: Float32Array.from([1.5, 2.5]) } });
    const bundle = new Bundle<{ hello: string }>(await maybeGunzip(gzipSync(bytes)));
    expect(bundle.meta.hello).toBe("world");
    expect([...bundle.i32("a")]).toEqual([...values]);
    expect([...bundle.f32("b")]).toEqual([1.5, 2.5]);
  });
});

describe("MinHeap", () => {
  it("pops keys in ascending order", () => {
    const heap = new MinHeap(2);
    const keys = [5, 1, 4, 2, 3, 0.5, 9];
    keys.forEach((k, i) => heap.push(k, i));
    const out: number[] = [];
    while (heap.size) {
      out.push(heap.peekKey());
      heap.pop();
    }
    expect(out).toEqual([...keys].sort((a, b) => a - b));
  });
});

describe("street search", () => {
  it("walks a grid at walking speed with Manhattan distances", () => {
    const { graph } = gridGraph(6, 100);
    const search = new StreetSearch(graph);
    const costs = walkCosts(graph, DEFAULT_OPTIONS);
    const start = graph.snap(lonOf(0), latOf(0), EdgeMode.WALK)!;
    const origin = start.distA < start.distB ? start.nodeA : start.nodeB;
    search.run([{ node: origin, time: 0, pred: -1 }], costs, 10_000);
    const far = graph.snap(lonOf(500), latOf(500), EdgeMode.WALK)!;
    const node = far.distA < far.distB ? far.nodeA : far.nodeB;
    expect(search.time[node]).toBeCloseTo(1000 / DEFAULT_OPTIONS.walkSpeed, -1);
  });

  it("resets state between runs, including small sparse runs", () => {
    const { graph } = gridGraph(8, 100);
    const search = new StreetSearch(graph);
    const costs = walkCosts(graph, DEFAULT_OPTIONS);
    search.run([{ node: 0, time: 0, pred: -1 }], costs, 10_000);
    const firstReached = search.time.filter(Number.isFinite).length;
    search.run([{ node: 0, time: 0, pred: -1 }], costs, 30);
    const smallReached = search.time.filter(Number.isFinite).length;
    expect(firstReached).toBe(graph.nodeCount);
    expect(smallReached).toBeLessThan(5);
  });

  it("keeps drivers to one-way directions while pedestrians go both ways", () => {
    // A ring of four one-way streets (counter-clockwise) 200 m on a side.
    const points: [number, number][] = [
      [0, 0],
      [200, 0],
      [200, 200],
      [0, 200],
    ];
    const tags = { highway: "residential", oneway: "yes" };
    const graph = buildGraph(points, [
      { nodes: [0, 1], tags },
      { nodes: [1, 2], tags },
      { nodes: [2, 3], tags },
      { nodes: [3, 0], tags },
    ]);
    const nodeAt = (x: number, y: number) => {
      const snap = graph.snap(lonOf(x), latOf(y), EdgeMode.WALK)!;
      return snap.distA < snap.distB ? snap.nodeA : snap.nodeB;
    };
    const a = nodeAt(0, 0);
    const d = nodeAt(0, 200);
    const search = new StreetSearch(graph);
    search.run([{ node: a, time: 0, pred: -1 }], carCosts(graph, "weekday", 3 * 3600), 10_000);
    const driveToD = search.time[d];
    search.run([{ node: a, time: 0, pred: -1 }], walkCosts(graph, DEFAULT_OPTIONS), 10_000);
    const walkToD = search.time[d];
    // Driving must go around three sides; walking takes the direct side.
    expect(driveToD).toBeGreaterThan(0);
    expect(walkToD).toBeCloseTo(200 / DEFAULT_OPTIONS.walkSpeed, -1);
    const driveSpeed = 600 / driveToD;
    expect(driveSpeed).toBeGreaterThan(5);
  });

  it("avoids stairs in step-free mode", () => {
    const points: [number, number][] = [
      [0, 0],
      [100, 0],
      [0, 300],
      [100, 300],
    ];
    const graph = buildGraph(points, [
      { nodes: [0, 1], tags: { highway: "steps" } },
      { nodes: [0, 2], tags: { highway: "footway" } },
      { nodes: [2, 3], tags: { highway: "footway" } },
      { nodes: [3, 1], tags: { highway: "footway" } },
    ]);
    const from = graph.snap(lonOf(0), latOf(0), EdgeMode.WALK)!;
    const to = graph.snap(lonOf(100), latOf(0), EdgeMode.WALK)!;
    const start = from.distA < from.distB ? from.nodeA : from.nodeB;
    const end = to.distA < to.distB ? to.nodeA : to.nodeB;
    const search = new StreetSearch(graph);
    search.run([{ node: start, time: 0, pred: -1 }], walkCosts(graph, DEFAULT_OPTIONS), 10_000);
    const withStairs = search.time[end];
    search.run([{ node: start, time: 0, pred: -1 }], walkCosts(graph, { ...DEFAULT_OPTIONS, stepFree: true }), 10_000);
    const stepFree = search.time[end];
    expect(withStairs).toBeLessThan(200);
    expect(stepFree).toBeGreaterThan(500);
  });
});

describe("travel-time field", () => {
  it("rasterizes, contours and explains a walking field", () => {
    const { graph } = gridGraph(11, 100);
    const router = new Router(graph, null, null);
    const result = router.computeField({
      lon: lonOf(500),
      lat: latOf(500),
      mode: "walk",
      day: "weekday",
      departure: 8 * 3600,
      maxMinutes: 15,
      options: DEFAULT_OPTIONS,
    });
    if ("error" in result) throw new Error(result.error);
    const grid = rasterize(graph, result.state.seconds, {
      maxSeconds: 15 * 60,
      cellMeters: 10,
      spillMeters: 40,
      walkSpeed: DEFAULT_OPTIONS.walkSpeed,
      segmentSpeed: result.segmentSpeed,
    });
    // Along the street, time grows with distance from the origin.
    const near = sampleGrid(grid, lonOf(500), latOf(600))!;
    const far = sampleGrid(grid, lonOf(500), latOf(900))!;
    expect(near).toBeLessThan(far);
    expect(far).toBeCloseTo(400 / DEFAULT_OPTIONS.walkSpeed / 60, 0);
    const [five, ten] = reachableArea(grid, [5, 10]);
    expect(five).toBeGreaterThan(0);
    expect(ten).toBeGreaterThan(five);
    const contours = fieldContours(grid, [5, 10]);
    expect(contours.features).toHaveLength(2);
    expect(contours.features[0].geometry.coordinates.length).toBeGreaterThan(0);

    const target = graph.snap(lonOf(800), latOf(500), EdgeMode.WALK)!;
    const journey = journeyTo(graph, null, result.state, target.nodeA)!;
    expect(journey.legs).toHaveLength(1);
    expect(journey.legs[0].kind).toBe("walk");
    expect(journey.legs[0].meters).toBeGreaterThan(250);
  });
});
