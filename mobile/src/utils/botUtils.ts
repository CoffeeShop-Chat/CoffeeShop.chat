/**
 * Bot detection utilities
 *
 * Identifies bot users (TriviaBot, SupportBot) to customize UI behavior.
 * Bot users should not display demographics, location, match percentages, star ratings
 * or an interest list (they are given every interest so that they match everyone).
 */

const BOT_USERNAMES = ['TriviaBot', 'SupportBot'] as const;

/**
 * Check if a username belongs to a bot account
 * @param username - Username to check
 * @returns true if the username is a bot, false otherwise
 */
export function isBot(username: string | null | undefined): boolean {
  if (!username) return false;
  return BOT_USERNAMES.includes(username as any);
}

/**
 * Check if a username is the TriviaBot
 * @param username - Username to check
 * @returns true if the username is TriviaBot
 */
export function isTriviaBot(username: string | null | undefined): boolean {
  return username === 'TriviaBot';
}

/**
 * Check if a username is the SupportBot
 * @param username - Username to check
 * @returns true if the username is SupportBot
 */
export function isSupportBot(username: string | null | undefined): boolean {
  return username === 'SupportBot';
}
