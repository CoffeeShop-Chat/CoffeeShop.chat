import { describe, it, expect } from "vitest";
import { peopleCount } from "@/lib/botUtils";
import { ratingSummary } from "@/lib/ratingDisplay";

// Live-site check, 2026-12-16: the TriviaBot chat header showed "5.0 (0)", and
// with nobody nearby the Active tab said "2 people" (the two bots).
describe("Active tab counts people, not bots", () => {
  it("leaves TriviaBot and SupportBot out of the count", () => {
    expect(peopleCount([{ username: "TriviaBot" }, { username: "SupportBot" }])).toBe(0);
    expect(peopleCount([{ username: "TriviaBot" }, { username: "ana" }, { username: "ben" }])).toBe(2);
  });
});

describe("rating summary", () => {
  it("says there are no ratings yet instead of a made-up 5.0", () => {
    expect(ratingSummary(null, 0)).toEqual({ rated: false, value: null, text: "No ratings yet" });
    expect(ratingSummary(5, 0)).toEqual({ rated: false, value: null, text: "No ratings yet" });
  });
  it("shows the average to one decimal once someone has rated", () => {
    expect(ratingSummary(4.25, 3)).toEqual({ rated: true, value: "4.3", text: "4.3" });
  });
});
