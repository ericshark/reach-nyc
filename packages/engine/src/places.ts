import { Bundle } from "./bundle.ts";
import { UNLINKED } from "./transit.ts";

export interface PlaceCategory {
  id: string;
  label: string;
  /** Counted in the "essential services" summary. */
  essential: boolean;
}

export interface PlacesMeta {
  categories: PlaceCategory[];
  /** Subcategory labels; the index is stored per place. */
  kinds: string[];
}

/**
 * Places (points of interest) and their links to the street network. Large places such as
 * parks have several access points (entrances or sampled edges); the nearest one counts.
 * Descriptive details live in a separate JSON file so routing data stays small.
 */
export class PlaceTable {
  readonly count: number;
  readonly lon: Int32Array;
  readonly lat: Int32Array;
  readonly category: Uint8Array;
  readonly kind: Uint16Array;
  readonly accessOffsets: Uint32Array;
  readonly accessA: Uint32Array;
  readonly accessB: Uint32Array;
  readonly accessDistA: Float32Array;
  readonly accessDistB: Float32Array;
  readonly meta: PlacesMeta;

  constructor(bundle: Bundle<PlacesMeta>) {
    this.lon = bundle.i32("placeLon");
    this.lat = bundle.i32("placeLat");
    this.category = bundle.u8("placeCategory");
    this.kind = bundle.u16("placeKind");
    this.accessOffsets = bundle.u32("accessOffsets");
    this.accessA = bundle.u32("accessA");
    this.accessB = bundle.u32("accessB");
    this.accessDistA = bundle.f32("accessDistA");
    this.accessDistB = bundle.f32("accessDistB");
    this.count = this.lon.length;
    this.meta = bundle.meta;
  }

  /**
   * Seconds to reach each place: travel to the nearest street node, then walk the last
   * stretch along the street to the place's access point.
   */
  times(nodeSeconds: Float32Array, walkSpeed: number, out = new Float32Array(this.count)): Float32Array {
    for (let p = 0; p < this.count; p++) {
      let best = Infinity;
      for (let k = this.accessOffsets[p]; k < this.accessOffsets[p + 1]; k++) {
        const a = this.accessA[k];
        const b = this.accessB[k];
        if (a !== UNLINKED) best = Math.min(best, nodeSeconds[a] + this.accessDistA[k] / walkSpeed);
        if (b !== UNLINKED) best = Math.min(best, nodeSeconds[b] + this.accessDistB[k] / walkSpeed);
      }
      out[p] = best;
    }
    return out;
  }
}
