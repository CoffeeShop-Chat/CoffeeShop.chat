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
