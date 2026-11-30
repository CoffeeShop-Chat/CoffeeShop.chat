import { describe, it, expect } from "vitest";
import { computeBadges, badgeStateForRow, groupCategoryDeltas, NO_BADGES } from "../../server/badges";

const NOW = new Date("2026-07-06T12:00:00Z");
const fresh = new Date(NOW.getTime() - 1 * 24 * 60 * 60 * 1000);        // 1 day ago
const dayThirty = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);   // exactly 30 days
const stale = new Date(NOW.getTime() - 31 * 24 * 60 * 60 * 1000);       // 31 days ago

function row(interest: string, answers: number, correct: number, at: Date) {
  return { interest, answerCount: answers, correctCount: correct, lastQualifyingDuelAt: at };
}

describe("computeBadges", () => {
  it("grants a badge at exactly the volume and accuracy floors (100 answers, 80%)", () => {
    const set = computeBadges([row("Technology", 100, 80, fresh)], true, NOW);
    expect(set.badges).toEqual(["Technology"]);
    expect(set.primaryBadge).toBe("Technology");
    expect(set.badgeCount).toBe(1);
  });

  it("denies below the volume floor (99 answers) even at 100% accuracy", () => {
    expect(computeBadges([row("Technology", 99, 99, fresh)], true, NOW)).toEqual(NO_BADGES);
  });

  it("denies below the accuracy floor (79/100)", () => {
    expect(computeBadges([row("Technology", 100, 79, fresh)], true, NOW)).toEqual(NO_BADGES);
  });

  it("day-30 edge: exactly 30 days old is still active; 31 days is not", () => {
    expect(computeBadges([row("Science", 100, 90, dayThirty)], true, NOW).badgeCount).toBe(1);
    expect(computeBadges([row("Science", 100, 90, stale)], true, NOW)).toEqual(NO_BADGES);
  });

  it("returns NO_BADGES for unregistered users regardless of stats", () => {
    expect(computeBadges([row("Technology", 500, 500, fresh)], false, NOW)).toEqual(NO_BADGES);
  });

  it("primary = highest correctCount, tiebreak accuracy, tiebreak alphabetical", () => {
    // Music: 200 correct beats the others on correctCount.
    // Art vs Anime both 150/170 correct — equal count AND equal accuracy → alphabetical (Anime first).
    const set = computeBadges([
      row("Art", 170, 150, fresh),
      row("Music", 250, 200, fresh),
      row("Anime", 170, 150, fresh),
    ], true, NOW);
    expect(set.primaryBadge).toBe("Music");
    expect(set.badges).toEqual(["Music", "Anime", "Art"]);
    expect(set.badgeCount).toBe(3);
  });

  it("accuracy tiebreak: equal correctCount, higher accuracy first", () => {
    const set = computeBadges([
      row("Travel", 125, 100, fresh),   // 80%
      row("Food", 100, 100, fresh),     // 100%
    ], true, NOW);
    expect(set.badges).toEqual(["Food", "Travel"]);
  });
});

describe("badgeStateForRow", () => {
  it("active / dormant / none", () => {
    expect(badgeStateForRow(row("Technology", 100, 80, fresh), NOW)).toBe("active");
    expect(badgeStateForRow(row("Technology", 100, 80, stale), NOW)).toBe("dormant");
    expect(badgeStateForRow(row("Technology", 40, 40, fresh), NOW)).toBe("none");
  });
});

describe("groupCategoryDeltas", () => {
  it("groups per (user, interest) with answer and correct counts", () => {
    const deltas = groupCategoryDeltas([
      { userId: "u1", interest: "Science", isCorrect: true },
      { userId: "u1", interest: "Science", isCorrect: false },
      { userId: "u1", interest: "Movies", isCorrect: true },
      { userId: "u2", interest: "Science", isCorrect: true },
    ]);
    expect(deltas).toContainEqual({ userId: "u1", interest: "Science", answers: 2, correct: 1 });
    expect(deltas).toContainEqual({ userId: "u1", interest: "Movies", answers: 1, correct: 1 });
    expect(deltas).toContainEqual({ userId: "u2", interest: "Science", answers: 1, correct: 1 });
    expect(deltas).toHaveLength(3);
  });

  it("returns [] for no rows", () => {
    expect(groupCategoryDeltas([])).toEqual([]);
  });
});
