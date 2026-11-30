import { DUEL_BASE_POINTS, DUEL_SPEED_BONUS } from "./duelConfig";

/**
 * Points for one duel answer. Correctness is binary; speed is a bonus scaled by
 * how much of the per-question timer remained when the answer landed. An answer
 * past the timer scores 0 (a timeout). This is the anti-cheat lever: a googled
 * answer arrives slow and earns little (spec §4.6). All timing comes from the
 * server, never the client.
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
export function computeAnswerBreakdown(isCorrect: boolean, msElapsed: number, timerMs: number): AnswerBreakdown {
  if (!isCorrect || msElapsed > timerMs) return { points: 0, basePoints: 0, speedBonus: 0 };
  const elapsed = Math.max(0, msElapsed);
  const fractionRemaining = (timerMs - elapsed) / timerMs;
  const speedBonus = Math.round(DUEL_SPEED_BONUS * fractionRemaining);
  return { points: DUEL_BASE_POINTS + speedBonus, basePoints: DUEL_BASE_POINTS, speedBonus };
}

export function computeAnswerPoints(isCorrect: boolean, msElapsed: number, timerMs: number): number {
  return computeAnswerBreakdown(isCorrect, msElapsed, timerMs).points;
}
