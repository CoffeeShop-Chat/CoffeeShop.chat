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
