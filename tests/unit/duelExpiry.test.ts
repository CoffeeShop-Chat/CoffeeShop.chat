/**
 * Duel screens said "expires in 48h" while the server's window is 24 h
 * (DUEL_TURN_WINDOW_HOURS). They now show the duel's real time left.
 */
import { describe, it, expect } from "vitest";
import { expiresInLabel } from "@/lib/duelExpiry";

const now = new Date("2026-12-17T12:00:00Z");

describe("expiresInLabel", () => {
  it("shows whole hours for a day-long window", () => {
    expect(expiresInLabel("2026-12-18T12:00:00Z", now)).toBe("expires in 24h");
    expect(expiresInLabel("2026-12-18T02:30:00Z", now)).toBe("expires in 14h");
  });
  it("shows minutes in the last hour", () => {
    expect(expiresInLabel("2026-12-17T12:45:00Z", now)).toBe("expires in 45m");
    expect(expiresInLabel("2026-12-17T12:00:30Z", now)).toBe("expires in 1m");
  });
  it("is null when the time is unknown or past", () => {
    expect(expiresInLabel(null, now)).toBeNull();
    expect(expiresInLabel(undefined, now)).toBeNull();
    expect(expiresInLabel("2026-12-17T11:00:00Z", now)).toBeNull();
    expect(expiresInLabel("not a date", now)).toBeNull();
  });
});
