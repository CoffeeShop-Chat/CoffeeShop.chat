import { describe, it, expect } from "vitest";
import { shouldRefreshLastActive, LAST_ACTIVE_REFRESH_MS } from "../../server/lastActive";

describe("shouldRefreshLastActive", () => {
  const now = new Date("2026-12-16T12:00:00Z");

  it("skips the write when lastActive is under a minute old", () => {
    expect(shouldRefreshLastActive(new Date(now.getTime() - 5_000), now)).toBe(false);
    expect(shouldRefreshLastActive(new Date(now.getTime() - LAST_ACTIVE_REFRESH_MS + 1), now)).toBe(false);
  });

  it("writes when lastActive is a minute or more old", () => {
    expect(shouldRefreshLastActive(new Date(now.getTime() - LAST_ACTIVE_REFRESH_MS), now)).toBe(true);
    expect(shouldRefreshLastActive(new Date(now.getTime() - 3_600_000), now)).toBe(true);
  });

  it("writes when lastActive is unknown, invalid or in the future", () => {
    expect(shouldRefreshLastActive(null, now)).toBe(true);
    expect(shouldRefreshLastActive(undefined, now)).toBe(true);
    expect(shouldRefreshLastActive(new Date("nope"), now)).toBe(true);
    expect(shouldRefreshLastActive(new Date(now.getTime() + 600_000), now)).toBe(true);
  });

  it("accepts an ISO string", () => {
    expect(shouldRefreshLastActive(new Date(now.getTime() - 1_000).toISOString(), now)).toBe(false);
  });

  it("refreshes well inside the one-hour discovery window", () => {
    expect(LAST_ACTIVE_REFRESH_MS).toBeLessThanOrEqual(60_000);
  });
});
