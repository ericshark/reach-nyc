import { describe, expect, it } from "vitest";
import { queryToState, stateToQuery } from "./url.ts";
import { DEFAULT_SETTINGS, useApp } from "./store.ts";

describe("share links", () => {
  it("round-trips the view state", () => {
    const state = {
      ...useApp.getState(),
      origin: { lon: -73.9855, lat: 40.758, label: "Times Square" },
      mode: "bike" as const,
      day: "sunday" as const,
      departure: 22 * 3600 + 15 * 60,
      cutoff: 45,
      timing: "typical" as const,
      settings: { ...DEFAULT_SETTINGS, stepFree: true, bikeProfile: "fast" as const },
      categories: ["park", "cafe"],
    };
    const { partial } = queryToState(`?${stateToQuery(state)}`);
    expect(partial.origin).toMatchObject({ label: "Times Square" });
    expect(partial.origin!.lon).toBeCloseTo(-73.9855, 4);
    expect(partial).toMatchObject({ mode: "bike", day: "sunday", departure: 80100, cutoff: 45, timing: "typical", categories: ["park", "cafe"] });
    expect(partial.settings).toMatchObject({ stepFree: true, bikeProfile: "fast" });
  });

  it("ignores invalid values instead of producing a broken view", () => {
    const { partial } = queryToState("?o=abc,def&m=teleport&d=monday&t=99:99&c=500&ws=9");
    expect(partial.origin).toBeUndefined();
    expect(partial.mode).toBeUndefined();
    expect(partial.day).toBeUndefined();
    expect(partial.departure).toBeUndefined();
    expect(partial.cutoff).toBeUndefined();
    expect(partial.settings).toEqual(DEFAULT_SETTINGS);
  });
});
