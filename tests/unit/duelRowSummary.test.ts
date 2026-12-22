/**
 * The duel list row used to read "768 · — · your run is in" — cryptic for a
 * newcomer (walkthrough 2026-12-17). It now says who scored what in words,
 * still hiding the opponent's score until the duel is over (fairness).
 */
import { describe, it, expect } from "vitest";
import { duelRowSummary } from "@/lib/duelRow";

const base = { isBotOpponent: false, opponentUsername: "MagicPenguin43", yourScore: 768, opponentScore: null as number | null, meta: "" };

describe("duelRowSummary", () => {
  it("waiting on the opponent", () => {
    expect(duelRowSummary({ ...base, uiStatus: "waiting", meta: "your run is in" })).toBe("You scored 768 · waiting for MagicPenguin43");
  });
  it("your turn, without revealing their score", () => {
    expect(duelRowSummary({ ...base, uiStatus: "your-turn", yourScore: 0, meta: "they're waiting" })).toBe("Your turn · MagicPenguin43 has played");
  });
  it("your turn when they haven't played either", () => {
    expect(duelRowSummary({ ...base, uiStatus: "your-turn", yourScore: 0, meta: "" })).toBe("Your turn");
  });
  it("finished duels show both scores and the rating change", () => {
    expect(duelRowSummary({ ...base, uiStatus: "won", opponentScore: 650, meta: "rated · +18" })).toBe("You 768 · MagicPenguin43 650 · rating +18");
  });
  it("practice duels against DuelBot say so", () => {
    expect(duelRowSummary({ ...base, isBotOpponent: true, opponentUsername: "DuelBot", uiStatus: "won", opponentScore: 400, meta: "practice" })).toBe("You 768 · DuelBot 400 · practice");
  });
  it("expired duels", () => {
    expect(duelRowSummary({ ...base, uiStatus: "expired", meta: "" })).toBe("You scored 768 · expired");
  });
  it("finished duels say casual or rated (ranked needs verified players since 2026-12-20)", () => {
    expect(duelRowSummary({ ...base, uiStatus: "won", opponentScore: 650, meta: "casual" })).toBe("You 768 · MagicPenguin43 650 · casual");
    expect(duelRowSummary({ ...base, uiStatus: "lost", opponentScore: 900, meta: "rated" })).toBe("You 768 · MagicPenguin43 900 · rated");
  });
});
