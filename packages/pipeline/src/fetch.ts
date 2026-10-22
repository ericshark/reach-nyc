import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface SourceRecord {
  id: string;
  url: string;
  file: string;
  bytes: number;
  sha256: string;
  lastModified: string | null;
  etag: string | null;
  fetchedAt: string;
}

interface FetchOptions {
  /** Use the cached copy without contacting the server (for repeat local builds). */
  offline?: boolean;
}

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

/**
 * Downloads `url` into `file`, revalidating a cached copy with If-None-Match /
 * If-Modified-Since. Returns a provenance record for the build manifest.
 */
export async function fetchSource(id: string, url: string, file: string, options: FetchOptions = {}): Promise<SourceRecord> {
  const metaPath = `${file}.meta.json`;
  const cached: SourceRecord | null = existsSync(metaPath) && existsSync(file) ? JSON.parse(readFileSync(metaPath, "utf8")) : null;
  if (cached && options.offline) return cached;
  if (!cached && options.offline && existsSync(file)) {
    const record: SourceRecord = {
      id,
      url,
      file,
      bytes: statSync(file).size,
      sha256: await sha256(file),
      lastModified: statSync(file).mtime.toUTCString(),
      etag: null,
      fetchedAt: new Date().toISOString(),
    };
    writeFileSync(metaPath, JSON.stringify(record, null, 2));
    return record;
  }

  mkdirSync(dirname(file), { recursive: true });
  const headers: Record<string, string> = { "user-agent": "Reach data pipeline (open-data accessibility explorer)" };
  if (cached?.etag) headers["if-none-match"] = cached.etag;
  if (cached?.lastModified) headers["if-modified-since"] = cached.lastModified;
  const response = await fetch(url, { headers, redirect: "follow" });
  if (response.status === 304 && cached) return { ...cached, fetchedAt: new Date().toISOString() };
  if (!response.ok || !response.body) {
    if (cached) {
      console.warn(`  ! ${id}: ${response.status} from server, using cached copy from ${cached.fetchedAt}`);
      return cached;
    }
    throw new Error(`Download failed for ${id} (${url}): HTTP ${response.status}`);
  }
  const partial = `${file}.partial`;
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(partial));
  renameSync(partial, file);
  const record: SourceRecord = {
    id,
    url,
    file,
    bytes: statSync(file).size,
    sha256: await sha256(file),
    lastModified: response.headers.get("last-modified"),
    etag: response.headers.get("etag"),
    fetchedAt: new Date().toISOString(),
  };
  writeFileSync(metaPath, JSON.stringify(record, null, 2));
  return record;
}
