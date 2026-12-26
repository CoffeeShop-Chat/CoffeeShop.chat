import { describe, expect, it, vi } from "vitest";
import { loadAround, stepOf, widen, type AroundStep } from "../../server/aroundDiscovery";
import { bandDistance, distanceBand } from "../../server/locationPrivacy";

const people = (step: AroundStep, n: number) => Array.from({ length: n }, (_, i) => ({ step, id: `${step}-${i}` }));
const count = (steps: unknown[][]) => steps.map((step) => step.length);

describe("widen", () => {
  const everyone = [...people(5, 30), ...people(4, 6), ...people(3, 6), ...people(2, 6)];
  it("adds nobody when 20 people are near", () => expect(widen(20, everyone)).toEqual([]));
  it("stops at the step that reaches 20", () => {
    expect(count(widen(14, everyone))).toEqual([6]);
    expect(count(widen(13, everyone))).toEqual([6, 6]);
    expect(count(widen(2, everyone))).toEqual([6, 6, 6]);
    expect(count(widen(1, everyone))).toEqual([6, 6, 6, 30]);
  });
  it("may stay below 20 at the last step", () => expect(count(widen(0, people(5, 3)))).toEqual([0, 0, 0, 3]));
});

it("names the step from the city, then the distance", () => {
  const viewer = { city: "Dhaka", country: "Bangladesh", district: null, latitude: 23.8, longitude: 90.4 };
  const elsewhere = { city: null, country: null, latitude: 1, longitude: 1 };
  expect(stepOf({ ...elsewhere, city: "Dhaka", country: "Bangladesh" }, viewer, 900)).toBe(2);
  expect([50, 50.1, 100, 100.1, 300, 300.1, null].map((km) => stepOf(elsewhere, viewer, km))).toEqual([2, 3, 3, 4, 4, 5, 5]);
});

it("turns a distance into a band, and null stays null", () => {
  expect([0, 10, 10.01, 50, 50.01, 100, 100.01, null].map(distanceBand))
    .toEqual(["under10", "under10", "under50", "under50", "under100", "under100", "over100", null]);
  expect((["under10", "under50", "under100", "over100", null] as const).map(bandDistance)).toEqual([10, 50, 100, null, null]);
});

it("widens with nobody when the snapshot cannot be read", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await loadAround(async () => { throw new Error("offline"); })).toEqual([]);
  log.mockRestore();
});
