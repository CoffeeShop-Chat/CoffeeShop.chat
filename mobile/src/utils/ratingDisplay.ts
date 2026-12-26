/**
 * How a user's star rating reads. With no ratings there is nothing to show:
 * the old default of "5.0 (0)" looked like a real score (live-site check,
 * 2026-12-16). Mirrors client/src/lib/ratingDisplay.ts on the web.
 */
export function ratingSummary(
  rating: number | null | undefined,
  count: number,
): {rated: boolean; value: string | null; text: string} {
  if (!count || rating == null) {
    return {rated: false, value: null, text: 'No ratings yet'};
  }
  const value = rating.toFixed(1);
  return {rated: true, value, text: value};
}

/**
 * `averageRating` in a profile payload (people list, friends, the chat card)
 * is the stored whole number: the average times 100, so 4.5 stars is 450.
 * Only `GET /api/users/:id/rating` answers in stars. Showing the stored number
 * as it comes read "500.0 from 1 rating" (seen on a phone, 2026-12-26).
 */
export function starsFromStored(stored: number | null | undefined): number {
  if (typeof stored !== 'number' || !Number.isFinite(stored) || stored <= 0) return 0;
  return Math.min(5, stored / 100);
}
