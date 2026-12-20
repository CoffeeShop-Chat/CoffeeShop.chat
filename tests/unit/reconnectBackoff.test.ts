import { describe, it, expect } from "vitest";
import { reconnectDelayMs } from "../../client/src/lib/reconnectBackoff";

describe("reconnectDelayMs", () => {
  it("spreads the first retry over 1–5 s", () => {
    expect(reconnectDelayMs(0, () => 0)).toBe(1000);
    expect(reconnectDelayMs(0, () => 0.5)).toBe(3000);
    expect(reconnectDelayMs(0, () => 0.999999)).toBeCloseTo(5000, -1);
  });

  it("applies ±50% jitter around an exponential base", () => {
    expect(reconnectDelayMs(1, () => 0.5)).toBe(2000);
    expect(reconnectDelayMs(1, () => 0)).toBe(1000);
    expect(reconnectDelayMs(1, () => 0.999999)).toBeCloseTo(3000, -1);
    expect(reconnectDelayMs(3, () => 0.5)).toBe(8000);
  });

  it("caps the base at 60 s and never goes under 1 s", () => {
    expect(reconnectDelayMs(20, () => 0.5)).toBe(60000);
    expect(reconnectDelayMs(20, () => 0.999999)).toBeLessThanOrEqual(90000);
    for (let a = 0; a < 12; a++) {
      expect(reconnectDelayMs(a, () => 0)).toBeGreaterThanOrEqual(1000);
    }
  });
});
