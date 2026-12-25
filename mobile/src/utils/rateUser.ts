// Words for rating another person. Pure: no native imports.
//
// The server accepts a rating only between people who have talked: the other
// person wrote first, or both have written (storage.canUserRate). The Rate
// action is offered everywhere a person's sheet opens, so someone who has not
// talked to the person yet is told why, instead of being shown stars that fail.

export const STARS = [5, 4, 3, 2, 1] as const;

export function notYetMessage(username: string): string {
  return `You can rate ${username} once the two of you have chatted.`;
}

/** What to say when the server refuses or cannot be reached. */
export function rateErrorMessage(error: unknown, username: string): string {
  const status = (error as {status?: number} | null)?.status;
  if (status === 403) return notYetMessage(username);
  if (status === 429) return 'You have rated a lot in a short time. Try again later.';
  return 'Your rating was not saved. Check your connection and try again.';
}

export function savedMessage(stars: number, username: string): string {
  return `You rated ${username} ${stars} ${stars === 1 ? 'star' : 'stars'}.`;
}
