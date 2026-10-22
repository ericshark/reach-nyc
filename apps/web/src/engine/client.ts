import * as Comlink from "comlink";
import type { EngineApi } from "./worker.ts";
import type { ComputeRequest, FieldPayload } from "./types.ts";

export const engine = Comlink.wrap<EngineApi>(new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));

let nextId = 1;
let running: Promise<unknown> | null = null;
let queued: { request: Omit<ComputeRequest, "id">; resolve: (value: FieldPayload | null) => void } | null = null;

/**
 * Coalesces compute requests: while one runs, only the latest pending request is kept,
 * so dragging a slider never builds up a backlog of stale fields. Superseded requests
 * resolve with null.
 */
export function requestField(request: Omit<ComputeRequest, "id">): Promise<FieldPayload | null> {
  return new Promise((resolve, reject) => {
    if (queued) queued.resolve(null);
    queued = { request, resolve };
    if (!running) void drain().catch(reject);
  });
}

async function drain(): Promise<void> {
  while (queued) {
    const { request, resolve } = queued;
    queued = null;
    const id = nextId++;
    running = engine.compute({ ...request, id });
    try {
      const result = await running;
      if (result && typeof result === "object" && "error" in result) {
        resolve(null);
        failureListener?.((result as { error: string }).error);
      } else resolve(result as FieldPayload);
    } finally {
      running = null;
    }
  }
}

let failureListener: ((error: string) => void) | null = null;
export function onComputeFailure(listener: (error: string) => void) {
  failureListener = listener;
}
