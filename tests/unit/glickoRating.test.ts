import { describe, it, expect } from "vitest";
import { settleDuelRatings, type RatingState } from "../../server/glickoRating";
import { GLICKO_DEFAULT_RATING, GLICKO_DEFAULT_RD } from "../../server/duelConfig";

const fresh = (): RatingState => ({ rating: GLICKO_DEFAULT_RATING, rd: GLICKO_DEFAULT_RD, volatility: 0.06 });

describe("settleDuelRatings", () => {
  it("raises the winner's rating and lowers the loser's", () => {
    const { winner, loser } = settleDuelRatings(fresh(), fresh(), "a");
    expect(winner.rating).toBeGreaterThan(GLICKO_DEFAULT_RATING);
    expect(loser.rating).toBeLessThan(GLICKO_DEFAULT_RATING);
  });
  it("shrinks rating deviation after a played game", () => {
    const { winner } = settleDuelRatings(fresh(), fresh(), "a");
    expect(winner.rd).toBeLessThan(GLICKO_DEFAULT_RD);
  });
  it("moves both ratings only modestly on a draw between equal players", () => {
    const { winner, loser } = settleDuelRatings(fresh(), fresh(), "draw");
    expect(Math.abs(winner.rating - GLICKO_DEFAULT_RATING)).toBeLessThan(20);
    expect(Math.abs(loser.rating - GLICKO_DEFAULT_RATING)).toBeLessThan(20);
  });
  it("rewards an underdog win more than a favored win", () => {
    const strong: RatingState = { rating: 1800, rd: 60, volatility: 0.06 };
    const weak: RatingState = { rating: 1300, rd: 60, volatility: 0.06 };
    const upset = settleDuelRatings(weak, strong, "a");
    const gainFromUpset = upset.winner.rating - 1300;
    const expected = settleDuelRatings(strong, weak, "a");
    const gainFromExpected = expected.winner.rating - 1800;
    expect(gainFromUpset).toBeGreaterThan(gainFromExpected);
  });
});
