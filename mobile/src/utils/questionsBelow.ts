/**
 * How many questions of a duel's result are not yet fully in view: those whose
 * lower edge is further down than what the scrolling part shows. All values in
 * the same coordinates as the scroll offset. A question not measured yet does
 * not count, so the marker never shows a number that then shrinks by itself.
 */
export function questionsBelow(
  lowerEdges: readonly (number | undefined)[],
  scrolledTo: number,
  viewHeight: number,
): number {
  if (viewHeight <= 0) return 0;
  const edge = scrolledTo + viewHeight + 1; // a rounding error is not a hidden question
  return lowerEdges.filter(y => y !== undefined && y > edge).length;
}
