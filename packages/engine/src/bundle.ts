/**
 * Reach binary bundle: a small container of named typed arrays plus JSON metadata.
 *
 * Layout: "RCHB" | u32 version | u32 headerBytes | header JSON (padded to 8) | section bytes.
 * Every section starts on an 8-byte boundary so it can be viewed without copying.
 * Sections marked `delta` store successive differences, which compress far better for
 * monotone or spatially ordered integers (CSR offsets, Hilbert-ordered coordinates).
 */

export type TypedArray =
  | Uint8Array
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint32Array
  | Int32Array
  | Float32Array
  | Float64Array;

type SectionType = "u8" | "i8" | "u16" | "i16" | "u32" | "i32" | "f32" | "f64";

interface SectionHeader {
  name: string;
  type: SectionType;
  offset: number;
  length: number;
  delta?: boolean;
}

interface BundleHeader {
  meta: unknown;
  sections: SectionHeader[];
}

export interface SectionInput {
  data: TypedArray;
  delta?: boolean;
}

const MAGIC = 0x42484352; // "RCHB" little-endian
const VERSION = 1;

function typeOf(array: TypedArray): SectionType {
  if (array instanceof Uint8Array) return "u8";
  if (array instanceof Int8Array) return "i8";
  if (array instanceof Uint16Array) return "u16";
  if (array instanceof Int16Array) return "i16";
  if (array instanceof Uint32Array) return "u32";
  if (array instanceof Int32Array) return "i32";
  if (array instanceof Float32Array) return "f32";
  return "f64";
}

function construct(type: SectionType, buffer: ArrayBuffer, offset: number, length: number) {
  switch (type) {
    case "u8":
      return new Uint8Array(buffer, offset, length);
    case "i8":
      return new Int8Array(buffer, offset, length);
    case "u16":
      return new Uint16Array(buffer, offset, length);
    case "i16":
      return new Int16Array(buffer, offset, length);
    case "u32":
      return new Uint32Array(buffer, offset, length);
    case "i32":
      return new Int32Array(buffer, offset, length);
    case "f32":
      return new Float32Array(buffer, offset, length);
    case "f64":
      return new Float64Array(buffer, offset, length);
  }
}

const align8 = (n: number) => (n + 7) & ~7;

/** Integer arrays only; the wrapping arithmetic of the typed array makes the round trip exact. */
function deltaEncode(array: TypedArray): TypedArray {
  const out = new (array.constructor as new (n: number) => TypedArray)(array.length);
  let previous = 0;
  for (let i = 0; i < array.length; i++) {
    out[i] = array[i] - previous;
    previous = array[i];
  }
  return out;
}

function deltaDecode(array: TypedArray): void {
  for (let i = 1; i < array.length; i++) array[i] += array[i - 1];
}

export function encodeBundle(meta: unknown, sections: Record<string, SectionInput>): Uint8Array {
  const headers: SectionHeader[] = [];
  const payloads: TypedArray[] = [];
  let cursor = 0;
  for (const [name, input] of Object.entries(sections)) {
    const type = typeOf(input.data);
    if (input.delta && (type === "f32" || type === "f64")) {
      throw new Error(`Section ${name}: delta encoding requires an integer array`);
    }
    const payload = input.delta ? deltaEncode(input.data) : input.data;
    headers.push({ name, type, offset: cursor, length: input.data.length, delta: input.delta });
    payloads.push(payload);
    cursor = align8(cursor + payload.byteLength);
  }
  const headerJson = new TextEncoder().encode(JSON.stringify({ meta, sections: headers }));
  const prefix = align8(12 + headerJson.byteLength);
  const out = new Uint8Array(prefix + cursor);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, VERSION, true);
  view.setUint32(8, headerJson.byteLength, true);
  out.set(headerJson, 12);
  headers.forEach((header, i) => {
    const payload = payloads[i];
    out.set(
      new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength),
      prefix + header.offset,
    );
  });
  return out;
}

export class Bundle<Meta = unknown> {
  readonly meta: Meta;
  private readonly sections = new Map<string, TypedArray>();

  constructor(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    if (view.getUint32(0, true) !== MAGIC) throw new Error("Not a Reach bundle");
    const version = view.getUint32(4, true);
    if (version !== VERSION) throw new Error(`Unsupported bundle version ${version}`);
    const headerBytes = view.getUint32(8, true);
    const header = JSON.parse(
      new TextDecoder().decode(new Uint8Array(buffer, 12, headerBytes)),
    ) as BundleHeader;
    const prefix = align8(12 + headerBytes);
    this.meta = header.meta as Meta;
    for (const section of header.sections) {
      const array = construct(section.type, buffer, prefix + section.offset, section.length);
      if (section.delta) deltaDecode(array);
      this.sections.set(section.name, array);
    }
  }

  has(name: string): boolean {
    return this.sections.has(name);
  }

  private get(name: string): TypedArray {
    const section = this.sections.get(name);
    if (!section) throw new Error(`Bundle is missing section "${name}"`);
    return section;
  }

  u8(name: string) {
    return this.get(name) as Uint8Array;
  }
  u16(name: string) {
    return this.get(name) as Uint16Array;
  }
  i16(name: string) {
    return this.get(name) as Int16Array;
  }
  u32(name: string) {
    return this.get(name) as Uint32Array;
  }
  i32(name: string) {
    return this.get(name) as Int32Array;
  }
  f32(name: string) {
    return this.get(name) as Float32Array;
  }
  f64(name: string) {
    return this.get(name) as Float64Array;
  }
}

const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;

/**
 * Bundles are published gzip-compressed so compression never depends on the static host.
 * Some hosts transparently decode `.gz` responses, so detect the magic bytes rather than
 * trusting the file name.
 */
export async function maybeGunzip(bytes: Uint8Array): Promise<ArrayBuffer> {
  if (bytes[0] === GZIP_MAGIC_0 && bytes[1] === GZIP_MAGIC_1) {
    const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).arrayBuffer();
  }
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.slice().buffer as ArrayBuffer);
}
