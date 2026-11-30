import { describe, it, expect } from "vitest";
import { chooseOpponent, type Candidate } from "../../server/duelMatchmaking";

describe("chooseOpponent", () => {
  it("prefers a live (online) human candidate", () => {
    const candidates: Candidate[] = [
      { userId: "async-1", isOnline: false },
      { userId: "live-1", isOnline: true },
    ];
    const r = chooseOpponent(candidates, { allowBot: true });
    expect(r.opponentId).toBe("live-1");
    expect(r.mode).toBe("live");
    expect(r.isBot).toBe(false);
  });
  it("falls back to an async human when none are online", () => {
    const r = chooseOpponent([{ userId: "async-1", isOnline: false }], { allowBot: true });
    expect(r.opponentId).toBe("async-1");
    expect(r.mode).toBe("async");
    expect(r.isBot).toBe(false);
  });
  it("falls back to a bot only when no humans exist and bot is allowed", () => {
    const r = chooseOpponent([], { allowBot: true });
    expect(r.isBot).toBe(true);
    expect(r.mode).toBe("bot");
  });
  it("returns no opponent when no humans and bot disallowed", () => {
    const r = chooseOpponent([], { allowBot: false });
    expect(r.opponentId).toBeNull();
    expect(r.isBot).toBe(false);
  });
});
