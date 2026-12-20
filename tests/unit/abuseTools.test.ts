/**
 * Pure helpers behind the admin spam-wave tools (same-network panel, bulk ban,
 * network bans). The repo has no React component-test setup, so the logic the
 * screens rely on lives in client/src/lib/abuseTools.ts and is pinned here.
 */
import { describe, it, expect } from "vitest";
import {
  BULK_BAN_MAX,
  DURATION_PRESETS,
  blockDays,
  blockEndsAt,
  durationLabel,
  usernamePreview,
  toggleSelection,
  selectAllUpTo,
  relativeTime,
  bulkBanResultText,
} from "../../client/src/lib/abuseTools";

describe("network-block durations", () => {
  it("offers the four presets from the design, in days", () => {
    expect(DURATION_PRESETS.map(p => [p.id, p.days])).toEqual([
      ["1d", 1], ["3d", 3], ["1w", 7], ["30d", 30],
    ]);
  });

  it("turns each preset into its day count", () => {
    expect(blockDays("1d", "")).toBe(1);
    expect(blockDays("3d", "")).toBe(3);
    expect(blockDays("1w", "")).toBe(7);
    expect(blockDays("30d", "")).toBe(30);
  });

  it("accepts a custom whole number from 1 to 365 only", () => {
    expect(blockDays("custom", "12")).toBe(12);
    expect(blockDays("custom", "365")).toBe(365);
    expect(blockDays("custom", "0")).toBeNull();
    expect(blockDays("custom", "366")).toBeNull();
    expect(blockDays("custom", "2.5")).toBeNull();
    expect(blockDays("custom", "")).toBeNull();
    expect(blockDays("custom", "abc")).toBeNull();
  });

  it("computes the end date from now", () => {
    const now = new Date("2026-12-16T18:40:00Z");
    expect(blockEndsAt(7, now).toISOString()).toBe("2026-12-23T18:40:00.000Z");
  });

  it("names the duration for the button", () => {
    expect(durationLabel(1)).toBe("1 day");
    expect(durationLabel(3)).toBe("3 days");
    expect(durationLabel(7)).toBe("1 week");
    expect(durationLabel(30)).toBe("30 days");
    expect(durationLabel(12)).toBe("12 days");
  });
});

describe("bulk-ban confirm list", () => {
  it("lists up to five names", () => {
    expect(usernamePreview(["a", "b", "c"])).toEqual({ shown: ["a", "b", "c"], more: 0 });
  });

  it("shows the first five and counts the rest", () => {
    expect(usernamePreview(["a", "b", "c", "d", "e", "f", "g"])).toEqual({ shown: ["a", "b", "c", "d", "e"], more: 2 });
  });

  it("explains the result in one line", () => {
    expect(bulkBanResultText({ banned: 3, skipped: 1 })).toBe("Banned 3 · skipped 1");
    expect(bulkBanResultText({ banned: 4, skipped: 0 })).toBe("Banned 4");
  });
});

describe("selection", () => {
  it("caps a selection at the server's limit of 200", () => {
    expect(BULK_BAN_MAX).toBe(200);
    const full = new Set(Array.from({ length: 200 }, (_, i) => `u${i}`));
    const after = toggleSelection(full, "u-new");
    expect(after.size).toBe(200);
    expect(after.has("u-new")).toBe(false);
  });

  it("toggles an id on and off", () => {
    const on = toggleSelection(new Set(), "x");
    expect(on.has("x")).toBe(true);
    expect(toggleSelection(on, "x").has("x")).toBe(false);
  });

  it("select-all adds only until the cap", () => {
    const start = new Set(Array.from({ length: 198 }, (_, i) => `u${i}`));
    const after = selectAllUpTo(start, ["a", "b", "c", "d"]);
    expect(after.size).toBe(200);
    expect(after.has("a") && after.has("b")).toBe(true);
    expect(after.has("c")).toBe(false);
  });
});

describe("relative times", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  it("describes the past", () => {
    expect(relativeTime(new Date("2026-12-16T11:59:30Z"), now)).toBe("just now");
    expect(relativeTime(new Date("2026-12-16T11:40:00Z"), now)).toBe("20 min ago");
    expect(relativeTime(new Date("2026-12-16T09:00:00Z"), now)).toBe("3 h ago");
    expect(relativeTime(new Date("2026-12-14T12:00:00Z"), now)).toBe("2 days ago");
  });

  it("describes the future", () => {
    expect(relativeTime(new Date("2026-12-22T12:00:00Z"), now)).toBe("in 6 days");
    expect(relativeTime(new Date("2026-12-16T15:00:00Z"), now)).toBe("in 3 h");
  });
});
