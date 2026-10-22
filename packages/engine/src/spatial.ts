/**
 * Uniform grid index over items with bounding boxes, stored as CSR typed arrays.
 * City-scale data is fairly evenly dense, so a fixed grid beats a tree for both build
 * time and memory, and the query cost is a handful of cells.
 */
export class GridIndex {
  readonly west: number;
  readonly south: number;
  readonly cellLon: number;
  readonly cellLat: number;
  readonly cols: number;
  readonly rows: number;
  private readonly offsets: Uint32Array;
  private readonly items: Uint32Array;
  private readonly seen: Uint32Array;
  private stamp = 0;

  /**
   * @param boxes Flat [west, south, east, north] per item, in degrees.
   */
  constructor(
    boxes: Float64Array,
    bounds: { west: number; south: number; east: number; north: number },
    cellLon: number,
    cellLat: number,
  ) {
    const count = boxes.length / 4;
    this.west = bounds.west;
    this.south = bounds.south;
    this.cellLon = cellLon;
    this.cellLat = cellLat;
    this.cols = Math.max(1, Math.ceil((bounds.east - bounds.west) / cellLon));
    this.rows = Math.max(1, Math.ceil((bounds.north - bounds.south) / cellLat));
    const cells = this.cols * this.rows;
    const counts = new Uint32Array(cells + 1);
    for (let i = 0; i < count; i++) {
      const [c0, r0, c1, r1] = this.cellRange(boxes, i);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) counts[r * this.cols + c + 1]++;
    }
    for (let i = 0; i < cells; i++) counts[i + 1] += counts[i];
    const cursor = counts.slice(0, cells);
    const items = new Uint32Array(counts[cells]);
    for (let i = 0; i < count; i++) {
      const [c0, r0, c1, r1] = this.cellRange(boxes, i);
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) items[cursor[r * this.cols + c]++] = i;
    }
    this.offsets = counts;
    this.items = items;
    this.seen = new Uint32Array(count);
  }

  private clampCol(lon: number): number {
    const c = Math.floor((lon - this.west) / this.cellLon);
    return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
  }

  private clampRow(lat: number): number {
    const r = Math.floor((lat - this.south) / this.cellLat);
    return r < 0 ? 0 : r >= this.rows ? this.rows - 1 : r;
  }

  private cellRange(boxes: Float64Array, i: number): [number, number, number, number] {
    return [
      this.clampCol(boxes[i * 4]),
      this.clampRow(boxes[i * 4 + 1]),
      this.clampCol(boxes[i * 4 + 2]),
      this.clampRow(boxes[i * 4 + 3]),
    ];
  }

  /** Calls `visit` once per item whose cells intersect the query box. */
  query(
    west: number,
    south: number,
    east: number,
    north: number,
    visit: (item: number) => void,
  ): void {
    if (++this.stamp === 0xffffffff) {
      this.seen.fill(0);
      this.stamp = 1;
    }
    const stamp = this.stamp;
    const c0 = this.clampCol(west);
    const c1 = this.clampCol(east);
    const r0 = this.clampRow(south);
    const r1 = this.clampRow(north);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * this.cols + c;
        for (let k = this.offsets[cell]; k < this.offsets[cell + 1]; k++) {
          const item = this.items[k];
          if (this.seen[item] === stamp) continue;
          this.seen[item] = stamp;
          visit(item);
        }
      }
    }
  }
}
