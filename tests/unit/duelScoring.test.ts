import { describe, it, expect } from "vitest";
import { computeAnswerPoints, computeAnswerBreakdown } from "../../server/duelScoring";
import { DUEL_BASE_POINTS, DUEL_SPEED_BONUS, DUEL_FULL_BONUS_MS, DUEL_QUESTION_TIMER_MS } from "../../server/duelConfig";

describe("computeAnswerPoints", () => {
  it("awards zero for an incorrect answer regardless of speed", () => {
    expect(computeAnswerPoints(false, 10, DUEL_QUESTION_TIMER_MS)).toBe(0);
  });

  it("awards base + full speed bonus for an instant correct answer", () => {
    expect(computeAnswerPoints(true, 0, DUEL_QUESTION_TIMER_MS)).toBe(DUEL_BASE_POINTS + DUEL_SPEED_BONUS);
  });

  it("awards only base points for a correct answer at the buzzer", () => {
    expect(computeAnswerPoints(true, DUEL_QUESTION_TIMER_MS, DUEL_QUESTION_TIMER_MS)).toBe(DUEL_BASE_POINTS);
  });

  it("awards roughly base + half bonus halfway through bonus decay", () => {
    const half = (DUEL_QUESTION_TIMER_MS + DUEL_FULL_BONUS_MS) / 2;
    expect(computeAnswerPoints(true, half, DUEL_QUESTION_TIMER_MS)).toBe(DUEL_BASE_POINTS + Math.round(DUEL_SPEED_BONUS * 0.5));
  });

  it("treats an over-time correct answer as a timeout (zero)", () => {
    expect(computeAnswerPoints(true, DUEL_QUESTION_TIMER_MS + 1, DUEL_QUESTION_TIMER_MS)).toBe(0);
  });

  it("clamps negative elapsed (clock skew) to the instant-answer case", () => {
    expect(computeAnswerPoints(true, -50, DUEL_QUESTION_TIMER_MS)).toBe(DUEL_BASE_POINTS + DUEL_SPEED_BONUS);
  });
});

describe("computeAnswerBreakdown", () => {
  it("splits a correct answer into base + speed bonus that sum to the total", () => {
    const half = (DUEL_QUESTION_TIMER_MS + DUEL_FULL_BONUS_MS) / 2;
    const b = computeAnswerBreakdown(true, half, DUEL_QUESTION_TIMER_MS);
    expect(b.basePoints).toBe(DUEL_BASE_POINTS);
    expect(b.speedBonus).toBe(Math.round(DUEL_SPEED_BONUS * 0.5));
    expect(b.points).toBe(b.basePoints + b.speedBonus);
    expect(b.points).toBe(computeAnswerPoints(true, half, DUEL_QUESTION_TIMER_MS));
  });

  it("zeroes base, bonus and total for an incorrect answer", () => {
    expect(computeAnswerBreakdown(false, 0, DUEL_QUESTION_TIMER_MS)).toEqual({ points: 0, basePoints: 0, speedBonus: 0 });
  });

  it("zeroes everything for an over-time (timeout) answer", () => {
    expect(computeAnswerBreakdown(true, DUEL_QUESTION_TIMER_MS + 1, DUEL_QUESTION_TIMER_MS)).toEqual({ points: 0, basePoints: 0, speedBonus: 0 });
  });

  it("gives full base + full bonus for an instant correct answer", () => {
    expect(computeAnswerBreakdown(true, 0, DUEL_QUESTION_TIMER_MS)).toEqual({
      points: DUEL_BASE_POINTS + DUEL_SPEED_BONUS,
      basePoints: DUEL_BASE_POINTS,
      speedBonus: DUEL_SPEED_BONUS,
    });
  });
});

it("keeps the full bonus during the reading window", () => {
  expect(computeAnswerPoints(true, DUEL_FULL_BONUS_MS, DUEL_QUESTION_TIMER_MS))
    .toBe(computeAnswerPoints(true, 0, DUEL_QUESTION_TIMER_MS));
});
