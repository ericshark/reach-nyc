import { closeSync, openSync, readSync, statSync } from "node:fs";
import { inflateSync } from "node:zlib";

/**
 * Minimal streaming reader for OpenStreetMap PBF files (https://wiki.openstreetmap.org/wiki/PBF_Format).
 * It decodes only what Reach needs (nodes, ways and their tags) with a hand-written protobuf
 * reader, which is several times faster than generic protobuf decoding for 70M+ nodes.
 */

class Reader {
  buf: Uint8Array;
  pos: number;
  end: number;

  constructor(buf: Uint8Array, pos = 0, end = buf.length) {
    this.buf = buf;
    this.pos = pos;
    this.end = end;
  }

  varint(): number {
    const buf = this.buf;
    let b = buf[this.pos++];
    let value = b & 0x7f;
    if (b < 0x80) return value;
    b = buf[this.pos++];
    value |= (b & 0x7f) << 7;
    if (b < 0x80) return value;
    b = buf[this.pos++];
    value |= (b & 0x7f) << 14;
    if (b < 0x80) return value;
    b = buf[this.pos++];
    value |= (b & 0x7f) << 21;
    if (b < 0x80) return value;
    let multiplier = 0x10000000;
    for (;;) {
      b = buf[this.pos++];
      value += (b & 0x7f) * multiplier;
      if (b < 0x80) return value;
      multiplier *= 128;
    }
  }

  svarint(): number {
    const n = this.varint();
    return n % 2 === 1 ? -(n + 1) / 2 : n / 2;
  }

  skip(wireType: number): void {
    if (wireType === 0) this.varint();
    else if (wireType === 2) {
      const length = this.varint();
      this.pos += length;
    }
    else if (wireType === 1) this.pos += 8;
    else if (wireType === 5) this.pos += 4;
    else throw new Error(`Unsupported wire type ${wireType}`);
  }

  /** Returns a sub-reader for a length-delimited field and advances past it. */
  sub(): Reader {
    const length = this.varint();
    const reader = new Reader(this.buf, this.pos, this.pos + length);
    this.pos += length;
    return reader;
  }
}

export interface PbfNode {
  id: number;
  lon: number;
  lat: number;
  tags: Record<string, string> | null;
}

export interface PbfWay {
  id: number;
  refs: number[];
  tags: Record<string, string>;
}

export interface PbfHandlers {
  /** Called for every node; tags are decoded only if `wantNodeTags` is true. */
  node?: (id: number, lon: number, lat: number, tags: Record<string, string> | null) => void;
  way?: (way: PbfWay) => void;
  wantNodeTags?: boolean;
  /** Optional cheap tag pre-filter: ways without any of these keys are skipped undecoded. */
  wayKeys?: Set<string>;
  progress?: (fraction: number) => void;
}

const decoder = new TextDecoder();

function readBlob(fd: number, position: number): { data: Uint8Array | null; next: number; type: string } {
  const lengthBytes = Buffer.alloc(4);
  if (readSync(fd, lengthBytes, 0, 4, position) < 4) return { data: null, next: -1, type: "" };
  const headerLength = lengthBytes.readUInt32BE(0);
  const headerBytes = Buffer.alloc(headerLength);
  readSync(fd, headerBytes, 0, headerLength, position + 4);
  const header = new Reader(headerBytes);
  let type = "";
  let dataSize = 0;
  while (header.pos < header.end) {
    const key = header.varint();
    const field = key >> 3;
    if (field === 1) {
      const length = header.varint();
      type = decoder.decode(headerBytes.subarray(header.pos, header.pos + length));
      header.pos += length;
    } else if (field === 3) dataSize = header.varint();
    else header.skip(key & 7);
  }
  const blobBytes = Buffer.alloc(dataSize);
  readSync(fd, blobBytes, 0, dataSize, position + 4 + headerLength);
  const blob = new Reader(blobBytes);
  let data: Uint8Array | null = null;
  while (blob.pos < blob.end) {
    const key = blob.varint();
    const field = key >> 3;
    if (field === 1) {
      const length = blob.varint();
      data = blobBytes.subarray(blob.pos, blob.pos + length);
      blob.pos += length;
    } else if (field === 3) {
      const length = blob.varint();
      data = inflateSync(blobBytes.subarray(blob.pos, blob.pos + length));
      blob.pos += length;
    } else if (field === 4 || field === 6 || field === 7) {
      throw new Error("Unsupported PBF compression (only raw and zlib blobs are supported)");
    } else blob.skip(key & 7);
  }
  return { data, next: position + 4 + headerLength + dataSize, type };
}

function packedVarints(reader: Reader, out: number[], signed: boolean, delta: boolean): void {
  const sub = reader.sub();
  let previous = 0;
  while (sub.pos < sub.end) {
    let value = signed ? sub.svarint() : sub.varint();
    if (delta) {
      value += previous;
      previous = value;
    }
    out.push(value);
  }
}

function decodePrimitiveBlock(data: Uint8Array, handlers: PbfHandlers): void {
  const block = new Reader(data);
  const strings: string[] = [];
  const groups: Reader[] = [];
  let granularity = 100;
  let latOffset = 0;
  let lonOffset = 0;
  while (block.pos < block.end) {
    const key = block.varint();
    const field = key >> 3;
    if (field === 1) {
      const table = block.sub();
      while (table.pos < table.end) {
        const k = table.varint();
        if (k >> 3 === 1) {
          const length = table.varint();
          strings.push(decoder.decode(data.subarray(table.pos, table.pos + length)));
          table.pos += length;
        } else table.skip(k & 7);
      }
    } else if (field === 2) groups.push(block.sub());
    else if (field === 17) granularity = block.varint();
    else if (field === 19) latOffset = block.varint();
    else if (field === 20) lonOffset = block.varint();
    else block.skip(key & 7);
  }

  const scale = granularity * 1e-9;
  for (const group of groups) {
    while (group.pos < group.end) {
      const key = group.varint();
      const field = key >> 3;
      if (field === 2 && handlers.node) decodeDense(group.sub(), strings, scale, latOffset, lonOffset, handlers);
      else if (field === 3 && handlers.way) decodeWay(group.sub(), strings, handlers);
      else group.skip(key & 7);
    }
  }
}

function decodeDense(
  dense: Reader,
  strings: string[],
  scale: number,
  latOffset: number,
  lonOffset: number,
  handlers: PbfHandlers,
): void {
  const ids: number[] = [];
  const lats: number[] = [];
  const lons: number[] = [];
  const keysVals: number[] = [];
  while (dense.pos < dense.end) {
    const key = dense.varint();
    const field = key >> 3;
    if (field === 1) packedVarints(dense, ids, true, true);
    else if (field === 8) packedVarints(dense, lats, true, true);
    else if (field === 9) packedVarints(dense, lons, true, true);
    else if (field === 10 && handlers.wantNodeTags) packedVarints(dense, keysVals, false, false);
    else dense.skip(key & 7);
  }
  let kv = 0;
  const node = handlers.node!;
  for (let i = 0; i < ids.length; i++) {
    let tags: Record<string, string> | null = null;
    if (keysVals.length) {
      while (kv < keysVals.length && keysVals[kv] !== 0) {
        tags ??= {};
        tags[strings[keysVals[kv]]] = strings[keysVals[kv + 1]];
        kv += 2;
      }
      kv++;
    }
    node(
      ids[i],
      (lonOffset * 1e-9) + lons[i] * scale,
      (latOffset * 1e-9) + lats[i] * scale,
      tags,
    );
  }
}

function decodeWay(way: Reader, strings: string[], handlers: PbfHandlers): void {
  let id = 0;
  const keys: number[] = [];
  const values: number[] = [];
  const refs: number[] = [];
  let refsReader: Reader | null = null;
  while (way.pos < way.end) {
    const key = way.varint();
    const field = key >> 3;
    if (field === 1) id = way.varint();
    else if (field === 2) packedVarints(way, keys, false, false);
    else if (field === 3) packedVarints(way, values, false, false);
    else if (field === 8) refsReader = way.sub();
    else way.skip(key & 7);
  }
  if (handlers.wayKeys && !keys.some((k) => handlers.wayKeys!.has(strings[k]))) return;
  if (refsReader) {
    let previous = 0;
    while (refsReader.pos < refsReader.end) {
      previous += refsReader.svarint();
      refs.push(previous);
    }
  }
  const tags: Record<string, string> = {};
  for (let i = 0; i < keys.length; i++) tags[strings[keys[i]]] = strings[values[i]];
  handlers.way!({ id, refs, tags });
}

/** Streams a PBF file once, calling handlers for nodes and ways in file order. */
export function readPbf(path: string, handlers: PbfHandlers): void {
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  try {
    let position = 0;
    let lastReport = 0;
    while (position >= 0 && position < size) {
      const { data, next, type } = readBlob(fd, position);
      if (!data) break;
      if (type === "OSMData") decodePrimitiveBlock(data, handlers);
      position = next;
      if (handlers.progress && position - lastReport > size / 50) {
        lastReport = position;
        handlers.progress(position / size);
      }
    }
  } finally {
    closeSync(fd);
  }
}
