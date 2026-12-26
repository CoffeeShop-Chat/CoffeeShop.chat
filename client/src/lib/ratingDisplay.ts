/**
 * How a user's star rating reads. With no ratings there is nothing to show:
 * the old default of "5.0 (0)" (seen on the TriviaBot chat header, 2026-12-16)
 * looked like a real score.
 */
export function ratingSummary(rating: number | null | undefined, count: number): { rated: boolean; value: string | null; text: string } {
  if (!count || rating == null) return { rated: false, value: null, text: "No ratings yet" };
  const value = rating.toFixed(1);
  return { rated: true, value, text: value };
}

/**
 * `averageRating` in a profile payload (people list, friends, admin lists) is
 * the stored whole number: the average times 100, so 4.5 stars is 450. Only
 * `GET /api/users/:id/rating` answers in stars. Shown as it comes it read
 * "500.0" with every star filled.
 */
export function starsFromStored(stored: number | null | undefined): number {
  if (typeof stored !== "number" || !Number.isFinite(stored) || stored <= 0) return 0;
  return Math.min(5, stored / 100);
}

/**
 * The rating a people-list row already carries, ready for a rating display:
 * stars and how many ratings. A count of zero is "no ratings", whatever the
 * stored average says. Undefined when the row does not carry both fields; the
 * display then asks the server itself, as it does where no row is at hand.
 */
export function summaryFromStored(row: {
  averageRating?: number | null;
  ratingCount?: number | null;
}): { rating: number | null; count: number } | undefined {
  const { averageRating, ratingCount } = row;
  if (ratingCount == null) return undefined;
  if (ratingCount <= 0) return { rating: null, count: 0 };
  if (averageRating == null) return undefined;
  return { rating: starsFromStored(averageRating), count: ratingCount };
}
