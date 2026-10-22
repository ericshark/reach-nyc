import { EdgeMode, LocalRuler, type GraphMeta, type SectionInput } from "@reach/engine";
import type { WayAttributes } from "../osm/tags.ts";

export interface GraphWay {
  /** Dense node indices into `lon`/`lat`. */
  refs: Int32Array;
  attrs: WayAttributes;
}

export interface GraphInput {
  ways: GraphWay[];
  lon: Float64Array;
  lat: Float64Array;
  /** Keep a segment only if both of its end nodes are inside the routing area. */
  inside: (lon: number, lat: number) => boolean;
  zoneOf: (lon: number, lat: number) => number;
  /** Disconnected pieces smaller than this (in nodes) are dropped as mapping fragments. */
  minComponentNodes: number;
  center: [number, number];
}

export interface GraphOutput {
  meta: GraphMeta;
  sections: Record<string, SectionInput>;
  stats: { nodes: number; segments: number; edges: number; droppedComponents: number; carNodes: number };
}

/** Position along a Hilbert curve; nearby points get nearby indices. */
export function hilbertIndex(x: number, y: number, order = 16): number {
  let d = 0;
  for (let s = 1 << (order - 1); s > 0; s >>= 1) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      const t = x;
      x = y;
      y = t;
    }
  }
  return d;
}

class UnionFind {
  parent: Int32Array;
  size: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    this.size = new Int32Array(n).fill(1);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }
  union(a: number, b: number): void {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return;
    if (this.size[ra] < this.size[rb]) [ra, rb] = [rb, ra];
    this.parent[rb] = ra;
    this.size[ra] += this.size[rb];
  }
}

/**
 * Strongly connected components (iterative Tarjan) over car edges. Drivers starting inside
 * a one-way dead end could never leave, so car access is kept only on the largest component.
 */
function largestStrongComponent(nodeCount: number, offsets: Uint32Array, targets: Uint32Array, usable: (e: number) => boolean): Uint8Array {
  const index = new Int32Array(nodeCount).fill(-1);
  const low = new Int32Array(nodeCount);
  const onStack = new Uint8Array(nodeCount);
  const stack = new Int32Array(nodeCount);
  let stackSize = 0;
  const callNode = new Int32Array(nodeCount);
  const callEdge = new Uint32Array(nodeCount);
  const component = new Int32Array(nodeCount).fill(-1);
  const componentSizes: number[] = [];
  let counter = 0;
  for (let root = 0; root < nodeCount; root++) {
    if (index[root] !== -1) continue;
    let depth = 0;
    callNode[0] = root;
    callEdge[0] = offsets[root];
    index[root] = low[root] = counter++;
    stack[stackSize++] = root;
    onStack[root] = 1;
    while (depth >= 0) {
      const v = callNode[depth];
      let e = callEdge[depth];
      let descended = false;
      for (; e < offsets[v + 1]; e++) {
        if (!usable(e)) continue;
        const w = targets[e];
        if (index[w] === -1) {
          callEdge[depth] = e + 1;
          depth++;
          callNode[depth] = w;
          callEdge[depth] = offsets[w];
          index[w] = low[w] = counter++;
          stack[stackSize++] = w;
          onStack[w] = 1;
          descended = true;
          break;
        } else if (onStack[w]) {
          low[v] = Math.min(low[v], index[w]);
        }
      }
      if (descended) continue;
      if (low[v] === index[v]) {
        const id = componentSizes.length;
        let size = 0;
        let w: number;
        do {
          w = stack[--stackSize];
          onStack[w] = 0;
          component[w] = id;
          size++;
        } while (w !== v);
        componentSizes.push(size);
      }
      depth--;
      if (depth >= 0) {
        const parent = callNode[depth];
        low[parent] = Math.min(low[parent], low[v]);
      }
    }
  }
  let largest = 0;
  for (let c = 1; c < componentSizes.length; c++) if (componentSizes[c] > componentSizes[largest]) largest = c;
  const keep = new Uint8Array(nodeCount);
  for (let n = 0; n < nodeCount; n++) keep[n] = component[n] === largest ? 1 : 0;
  return keep;
}

export function buildStreetGraph(input: GraphInput): GraphOutput {
  const { ways, lon, lat } = input;
  const ruler = new LocalRuler(input.center[1]);

  // Nodes used by more than one way, plus way ends, become graph vertices.
  const usage = new Uint8Array(lon.length);
  for (const way of ways) {
    const refs = way.refs;
    for (let i = 0; i < refs.length; i++) {
      const extra = i === 0 || i === refs.length - 1 ? 2 : 1;
      usage[refs[i]] = Math.min(255, usage[refs[i]] + extra);
    }
  }

  const segStart: number[] = [];
  const segEnd: number[] = [];
  const segShapeStart: number[] = [];
  const shape: number[] = [];
  const segWay: number[] = [];
  const segLength: number[] = [];
  for (let w = 0; w < ways.length; w++) {
    const refs = ways[w].refs;
    let start = 0;
    for (let i = 1; i < refs.length; i++) {
      if (usage[refs[i]] < 2 && i < refs.length - 1) continue;
      const a = refs[start];
      const b = refs[i];
      let length = 0;
      for (let k = start + 1; k <= i; k++) length += ruler.distance(lon[refs[k - 1]], lat[refs[k - 1]], lon[refs[k]], lat[refs[k]]);
      if (length > 0.05 && input.inside(lon[a], lat[a]) && input.inside(lon[b], lat[b])) {
        segStart.push(a);
        segEnd.push(b);
        segShapeStart.push(shape.length);
        for (let k = start + 1; k < i; k++) shape.push(refs[k]);
        segWay.push(w);
        segLength.push(length);
      }
      start = i;
    }
  }
  segShapeStart.push(shape.length);

  // Provisional vertex ids for dense nodes that end a segment.
  const vertexOf = new Int32Array(lon.length).fill(-1);
  let vertexCount = 0;
  for (let s = 0; s < segStart.length; s++) {
    for (const d of [segStart[s], segEnd[s]]) if (vertexOf[d] === -1) vertexOf[d] = vertexCount++;
  }
  const uf = new UnionFind(vertexCount);
  for (let s = 0; s < segStart.length; s++) uf.union(vertexOf[segStart[s]], vertexOf[segEnd[s]]);
  const roots = new Set<number>();
  let droppedComponents = 0;
  const keepVertex = new Uint8Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const root = uf.find(v);
    if (uf.size[root] >= input.minComponentNodes) keepVertex[v] = 1;
    else if (!roots.has(root)) {
      roots.add(root);
      droppedComponents++;
    }
  }

  // Final vertex order follows a Hilbert curve for memory locality and compression.
  const kept: number[] = [];
  const denseOfVertex = new Int32Array(vertexCount);
  for (let d = 0; d < lon.length; d++) if (vertexOf[d] !== -1) denseOfVertex[vertexOf[d]] = d;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (let v = 0; v < vertexCount; v++) {
    if (!keepVertex[v]) continue;
    kept.push(v);
    const d = denseOfVertex[v];
    west = Math.min(west, lon[d]);
    east = Math.max(east, lon[d]);
    south = Math.min(south, lat[d]);
    north = Math.max(north, lat[d]);
  }
  const span = 65535;
  const hilbert = new Float64Array(vertexCount);
  for (const v of kept) {
    const d = denseOfVertex[v];
    const x = Math.round(((lon[d] - west) / Math.max(1e-9, east - west)) * span);
    const y = Math.round(((lat[d] - south) / Math.max(1e-9, north - south)) * span);
    hilbert[v] = hilbertIndex(x, y);
  }
  kept.sort((a, b) => hilbert[a] - hilbert[b]);
  const finalOf = new Int32Array(vertexCount).fill(-1);
  kept.forEach((v, i) => (finalOf[v] = i));
  const nodeCount = kept.length;

  // Segments ordered by their first vertex.
  const segOrder: number[] = [];
  for (let s = 0; s < segStart.length; s++) if (keepVertex[vertexOf[segStart[s]]]) segOrder.push(s);
  segOrder.sort((x, y) => finalOf[vertexOf[segStart[x]]] - finalOf[vertexOf[segStart[y]]]);
  const S = segOrder.length;

  const names = [""];
  const nameIndex = new Map<string, number>([["", 0]]);
  const nameOf = (name: string) => {
    let i = nameIndex.get(name);
    if (i === undefined) {
      i = names.length;
      names.push(name);
      nameIndex.set(name, i);
    }
    return i;
  };

  const segA = new Uint32Array(S);
  const segB = new Uint32Array(S);
    const segClass = new Uint8Array(S);
  const segBike = new Uint8Array(S);
  const segFlags = new Uint8Array(S);
  const segMaxSpeed = new Uint8Array(S);
  const segName = new Uint32Array(S);
  const geomOffsets = new Uint32Array(S + 1);
  const geomPoints: number[] = [];
  const forwardModes = new Uint8Array(S);
  const backwardModes = new Uint8Array(S);
  for (let i = 0; i < S; i++) {
    const s = segOrder[i];
    const attrs = ways[segWay[s]].attrs;
    segA[i] = finalOf[vertexOf[segStart[s]]];
    segB[i] = finalOf[vertexOf[segEnd[s]]];
    segClass[i] = attrs.roadClass;
    segBike[i] = attrs.bike;
    segFlags[i] = attrs.flags;
    segMaxSpeed[i] = attrs.maxSpeedKmh;
    segName[i] = nameOf(attrs.name);
    forwardModes[i] = attrs.forward;
    backwardModes[i] = attrs.backward;
    geomOffsets[i] = geomPoints.length;
    for (let k = segShapeStart[s]; k < segShapeStart[s + 1]; k++) geomPoints.push(shape[k]);
  }
  geomOffsets[S] = geomPoints.length;

  const buildCsr = () => {
    const degree = new Uint32Array(nodeCount + 1);
    for (let i = 0; i < S; i++) {
      if (forwardModes[i]) degree[segA[i] + 1]++;
      if (backwardModes[i]) degree[segB[i] + 1]++;
    }
    for (let n = 0; n < nodeCount; n++) degree[n + 1] += degree[n];
    const cursor = degree.slice(0, nodeCount);
    const edgeCount = degree[nodeCount];
    const edgeTarget = new Uint32Array(edgeCount);
    const edgeSeg = new Uint32Array(edgeCount);
    const edgeModes = new Uint8Array(edgeCount);
    for (let i = 0; i < S; i++) {
      if (forwardModes[i]) {
        const e = cursor[segA[i]]++;
        edgeTarget[e] = segB[i];
        edgeSeg[e] = i;
        edgeModes[e] = forwardModes[i];
      }
      if (backwardModes[i]) {
        const e = cursor[segB[i]]++;
        edgeTarget[e] = segA[i];
        edgeSeg[e] = i;
        edgeModes[e] = backwardModes[i];
      }
    }
    return { edgeOffsets: degree, edgeTarget, edgeSeg, edgeModes };
  };

  let csr = buildCsr();
  const carKeep = largestStrongComponent(nodeCount, csr.edgeOffsets, csr.edgeTarget, (e) => (csr.edgeModes[e] & EdgeMode.CAR) !== 0);
  let carNodes = 0;
  for (let n = 0; n < nodeCount; n++) carNodes += carKeep[n];
  for (let i = 0; i < S; i++) {
    if (!carKeep[segA[i]] || !carKeep[segB[i]]) {
      forwardModes[i] &= ~EdgeMode.CAR;
      backwardModes[i] &= ~EdgeMode.CAR;
    }
  }
  csr = buildCsr();

  const nodeLon = new Int32Array(nodeCount);
  const nodeLat = new Int32Array(nodeCount);
  const nodeZone = new Uint8Array(nodeCount);
  kept.forEach((v, i) => {
    const d = denseOfVertex[v];
    nodeLon[i] = Math.round(lon[d] * 1e6);
    nodeLat[i] = Math.round(lat[d] * 1e6);
    nodeZone[i] = input.zoneOf(lon[d], lat[d]);
  });
  // Segment B relative to A: small numbers thanks to the Hilbert vertex order.
  const segBRel = new Int32Array(S);
  for (let i = 0; i < S; i++) segBRel[i] = segB[i] - segA[i];
  const geomLon = new Int32Array(geomPoints.length);
  const geomLat = new Int32Array(geomPoints.length);
  geomPoints.forEach((d, i) => {
    geomLon[i] = Math.round(lon[d] * 1e6);
    geomLat[i] = Math.round(lat[d] * 1e6);
  });

  return {
    meta: {
      names,
      bounds: { west, south, east, north },
      center: input.center,
    },
    sections: {
      nodeLon: { data: nodeLon, delta: true },
      nodeLat: { data: nodeLat, delta: true },
      nodeZone: { data: nodeZone },
      segA: { data: segA, delta: true },
      segBRel: { data: segBRel },
      segForward: { data: forwardModes },
      segBackward: { data: backwardModes },
      segClass: { data: segClass },
      segBike: { data: segBike },
      segFlags: { data: segFlags },
      segMaxSpeed: { data: segMaxSpeed },
      segName: { data: segName },
      geomOffsets: { data: geomOffsets, delta: true },
      geomLon: { data: geomLon, delta: true },
      geomLat: { data: geomLat, delta: true },
    },
    stats: { nodes: nodeCount, segments: S, edges: csr.edgeTarget.length, droppedComponents, carNodes },
  };
}
