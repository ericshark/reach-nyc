import type { StreetGraph } from "./graph.ts";
import { MinHeap } from "./heap.ts";
import type { SegmentCosts } from "./modes.ts";

/** Predecessor codes: >= 0 is the incoming directed edge; these mark search seeds. */
export const PRED_ORIGIN = -1;
/** A walk that starts where the traveler left a car or bike (see Router bike/car fields). */
export const PRED_HANDOFF = -2;
/** Seeds from transit stops are stored as PRED_STOP_BASE - stopIndex. */
export const PRED_STOP_BASE = -3;
export const NO_PRED = -0x7fffffff;

export interface Seed {
  node: number;
  /** Seconds after departure. */
  time: number;
  /** Generalized cost; defaults to `time`. */
  cost?: number;
  pred: number;
}

/**
 * One-to-all shortest paths on the street graph (Dijkstra with lazy deletion).
 * Buffers are reused across runs because a city graph has around a million nodes.
 */
export class StreetSearch {
  readonly time: Float32Array;
  readonly cost: Float32Array;
  readonly pred: Int32Array;
  private readonly heap = new MinHeap(1 << 16);
  private readonly graph: StreetGraph;
  /** Nodes written by the last run, so small searches reset in proportion to their size. */
  private touched = new Uint32Array(1 << 16);
  private touchedCount = 0;
  private touchedOverflow = true;

  constructor(graph: StreetGraph) {
    this.graph = graph;
    this.time = new Float32Array(graph.nodeCount).fill(Infinity);
    this.cost = new Float32Array(graph.nodeCount).fill(Infinity);
    this.pred = new Int32Array(graph.nodeCount).fill(NO_PRED);
  }

  private reset(): void {
    const { time, cost, pred } = this;
    if (this.touchedOverflow) {
      time.fill(Infinity);
      cost.fill(Infinity);
      pred.fill(NO_PRED);
    } else {
      for (let i = 0; i < this.touchedCount; i++) {
        const n = this.touched[i];
        time[n] = Infinity;
        cost[n] = Infinity;
        pred[n] = NO_PRED;
      }
    }
    this.touchedCount = 0;
    this.touchedOverflow = false;
  }

  private touch(node: number): void {
    if (this.touchedOverflow) return;
    if (this.touchedCount === this.touched.length) {
      if (this.touched.length >= this.graph.nodeCount / 8) {
        this.touchedOverflow = true;
        return;
      }
      const grown = new Uint32Array(this.touched.length * 2);
      grown.set(this.touched);
      this.touched = grown;
    }
    this.touched[this.touchedCount++] = node;
  }

  /** Visits every node reached by the last run. */
  forEachReached(visit: (node: number) => void): void {
    if (this.touchedOverflow) {
      for (let n = 0; n < this.time.length; n++) if (this.time[n] !== Infinity) visit(n);
    } else {
      for (let i = 0; i < this.touchedCount; i++) visit(this.touched[i]);
    }
  }

  run(seeds: Seed[], costs: SegmentCosts, maxTime: number): void {
    const { time, cost, pred, heap } = this;
    const { edgeOffsets, edgeTarget, edgeSeg, edgeModes } = this.graph;
    const { bit, pushBit, time: segTime, cost: segCost, pushTime, pushCost } = costs;
    this.reset();
    heap.clear();

    // Keys are rounded to Float32 so they compare exactly with the stored costs;
    // otherwise rounding makes fresh heap entries look stale and the search stops early.
    for (const seed of seeds) {
      const seedCost = Math.fround(seed.cost ?? seed.time);
      if (seed.time > maxTime || seedCost >= cost[seed.node]) continue;
      if (cost[seed.node] === Infinity) this.touch(seed.node);
      cost[seed.node] = seedCost;
      time[seed.node] = seed.time;
      pred[seed.node] = seed.pred;
      heap.push(seedCost, seed.node);
    }

    while (heap.size > 0) {
      const key = heap.peekKey();
      const u = heap.pop();
      if (key > cost[u]) continue;
      const tu = time[u];
      for (let e = edgeOffsets[u], end = edgeOffsets[u + 1]; e < end; e++) {
        const modes = edgeModes[e];
        const s = edgeSeg[e];
        let dt: number;
        let dc: number;
        if (modes & bit) {
          dt = segTime[s];
          dc = segCost[s];
        } else if (modes & pushBit && pushTime && pushCost) {
          dt = pushTime[s];
          dc = pushCost[s];
        } else continue;
        const nt = tu + dt;
        if (nt > maxTime) continue;
        const v = edgeTarget[e];
        const nc = Math.fround(key + dc);
        if (nc < cost[v]) {
          if (cost[v] === Infinity) this.touch(v);
          cost[v] = nc;
          time[v] = nt;
          pred[v] = e;
          heap.push(nc, v);
        }
      }
    }
  }
}
