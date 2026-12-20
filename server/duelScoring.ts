import type { DuelRules } from "@shared/schema";
import { DUEL_BASE_POINTS, DUEL_SPEED_BONUS, DUEL_FULL_BONUS_MS, DUEL_QUESTION_TIMER_MS } from "./duelConfig";

export const currentRules: DuelRules = {
  timerMs: Math.max(1000, DUEL_QUESTION_TIMER_MS),
  basePoints: Math.max(1, DUEL_BASE_POINTS),
  speedBonus: Math.max(0, DUEL_SPEED_BONUS),
  fullBonusMs: Math.min(DUEL_FULL_BONUS_MS, Math.max(1000, DUEL_QUESTION_TIMER_MS) / 2),
};

// Pre-rollout matches used these defaults and never verified every reveal.
export const legacyRules: DuelRules = { timerMs: 15000, basePoints: 100, speedBonus: 100, fullBonusMs: 0 };

/**
 * Points for one duel answer. Correctness is binary; speed is a bonus scaled by
 * how much of the per-question timer remained when the answer landed. An answer
 * past the timer scores 0. The opening reading window pays the full bonus
 * so faster automation has no advantage within it. Timing is server-side.
 */
export interface AnswerBreakdown {
  /** Total points awarded (basePoints + speedBonus). */
  points: number;
  /** Flat points for correctness; 0 on a wrong/timeout answer. */
  basePoints: number;
  /** Speed component, scaled by the fraction of the timer remaining. */
  speedBonus: number;
}

/**
 * Like {@link computeAnswerPoints}, but also exposes the base/speed split so the
 * client can show "{base} base + {bonus} speed bonus". Single source of truth:
 * `computeAnswerPoints` delegates here.
 */
export function computeAnswerBreakdown(isCorrect: boolean, msElapsed: number, timerMs: number, rules = currentRules): AnswerBreakdown {
  if (!isCorrect || msElapsed > timerMs) return { points: 0, basePoints: 0, speedBonus: 0 };
  const elapsed = Math.max(0, msElapsed);
  const grace = Math.min(rules.fullBonusMs, timerMs / 2);
  const fractionRemaining = Math.min(1, (timerMs - elapsed) / (timerMs - grace));
  const speedBonus = Math.round(rules.speedBonus * fractionRemaining);
  return { points: rules.basePoints + speedBonus, basePoints: rules.basePoints, speedBonus };
}

export function computeAnswerPoints(isCorrect: boolean, msElapsed: number, timerMs: number): number {
  return computeAnswerBreakdown(isCorrect, msElapsed, timerMs).points;
}
