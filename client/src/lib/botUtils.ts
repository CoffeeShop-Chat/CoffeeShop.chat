/**
 * Utility functions for bot detection and handling
 */

const BOT_USERNAMES = ['TriviaBot', 'SupportBot'] as const;

/**
 * Check if a user is a bot based on their username
 */
export function isBot(username: string | null | undefined): boolean {
  if (!username) return false;
  return BOT_USERNAMES.includes(username as any);
}

/**
 * Check if a username matches TriviaBot
 */
export function isTriviaBot(username: string | null | undefined): boolean {
  return username === 'TriviaBot';
}

/**
 * Check if a username matches SupportBot
 */
export function isSupportBot(username: string | null | undefined): boolean {
  return username === 'SupportBot';
}

/** How many of these users are people (the bots are left out of headcounts). */
export function peopleCount(users: ReadonlyArray<{ username: string | null | undefined }>): number {
  return users.filter((u) => !isBot(u.username)).length;
}
