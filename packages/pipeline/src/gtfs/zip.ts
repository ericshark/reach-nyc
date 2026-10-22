import { readFileSync } from "node:fs";
import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";

/** Splits a CSV line, handling quoted fields with embedded commas and doubled quotes. */
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(field);
      field = "";
    } else field += c;
  }
  out.push(field);
  return out;
}

export type Row = (column: string) => string;

/**
 * Streams the named CSV files out of a GTFS zip without extracting it, calling `onRow`
 * with a column accessor. Large files (stop_times.txt is ~150 MB for Brooklyn buses) are
 * decompressed incrementally.
 */
export function readZipCsv(zipPath: string, files: Record<string, (row: Row) => void>): Set<string> {
  const found = new Set<string>();
  const buffer = readFileSync(zipPath);
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  unzip.onfile = (file) => {
    const name = file.name.split("/").pop()!;
    const handler = files[name];
    if (!handler) return;
    found.add(name);
    const decoder = new TextDecoder("utf-8");
    let pending = "";
    let header: Map<string, number> | null = null;
    let fields: string[] = [];
    const row: Row = (column) => {
      const index = header!.get(column);
      return index === undefined ? "" : (fields[index] ?? "").trim();
    };
    const consume = (line: string) => {
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (!line) return;
      if (!header) {
        header = new Map(splitCsv(line.replace(/^\uFEFF/, "")).map((h, i) => [h.trim().replace(/^"|"$/g, ""), i]));
        return;
      }
      fields = splitCsv(line);
      handler(row);
    };
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      pending += decoder.decode(chunk, { stream: !final });
      let start = 0;
      for (;;) {
        const newline = pending.indexOf("\n", start);
        if (newline < 0) break;
        consume(pending.slice(start, newline));
        start = newline + 1;
      }
      pending = pending.slice(start);
      if (final && pending) {
        consume(pending);
        pending = "";
      }
    };
    file.start();
  };
  const chunk = 1 << 20;
  for (let offset = 0; offset < buffer.length; offset += chunk) {
    unzip.push(buffer.subarray(offset, Math.min(buffer.length, offset + chunk)), offset + chunk >= buffer.length);
  }
  return found;
}

/** "25:10:00" → seconds; returns NaN for blank (non-timepoint) values. */
export function parseTime(value: string): number {
  if (!value) return NaN;
  const parts = value.split(":");
  return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2] ?? 0);
}
