import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

export interface PublishedFile {
  file: string;
  bytes: number;
  compressedBytes: number;
}

/**
 * Writes content-hashed, gzip-compressed files so browsers and CDNs can cache them forever.
 * The manifest itself is not hashed; it is the entry point that names everything else.
 */
export class Publisher {
  readonly dir: string;
  readonly files: Record<string, PublishedFile> = {};

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    for (const file of readdirSync(dir)) rmSync(join(dir, file), { force: true, recursive: true });
  }

  add(key: string, name: string, extension: string, content: Uint8Array | string): string {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const compressed = gzipSync(bytes, { level: 9 });
    const file = `${name}.${hash}.${extension}.gz`;
    writeFileSync(join(this.dir, file), compressed);
    this.files[key] = { file, bytes: bytes.byteLength, compressedBytes: compressed.byteLength };
    return file;
  }

  json(key: string, name: string, value: unknown): string {
    return this.add(key, name, "json", JSON.stringify(value));
  }

  writeManifest(manifest: unknown): void {
    writeFileSync(join(this.dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  }
}
