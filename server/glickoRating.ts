// Thin, testable wrapper over the well-tested `glicko2` package (spec §4.5):
// we own a tiny, stable interface and can swap the engine without touching callers.
import { Glicko2 } from "glicko2";
import { GLICKO_DEFAULT_VOL } from "./duelConfig";

export interface RatingState { rating: number; rd: number; volatility: number; }
export type DuelOutcome = "a" | "b" | "draw";
export interface SettledRatings { winner: RatingState; loser: RatingState; a: RatingState; b: RatingState; }

/**
 * Settle one 1v1 result into updated Glicko-2 states for both players. `outcome`
 * is from player a's perspective. Returns NEW states; never mutates inputs.
 */
export function settleDuelRatings(aState: RatingState, bState: RatingState, outcome: DuelOutcome): SettledRatings {
  const ranking = new Glicko2({ tau: 0.5, rating: 1500, rd: 350, vol: GLICKO_DEFAULT_VOL });
  const a = ranking.makePlayer(aState.rating, aState.rd, aState.volatility);
  const b = ranking.makePlayer(bState.rating, bState.rd, bState.volatility);
  const score = outcome === "a" ? 1 : outcome === "b" ? 0 : 0.5;
  ranking.updateRatings([[a, b, score]]);
  const aOut: RatingState = { rating: a.getRating(), rd: a.getRd(), volatility: a.getVol() };
  const bOut: RatingState = { rating: b.getRating(), rd: b.getRd(), volatility: b.getVol() };
  const aWon = outcome !== "b";
  return { a: aOut, b: bOut, winner: aWon ? aOut : bOut, loser: aWon ? bOut : aOut };
}
