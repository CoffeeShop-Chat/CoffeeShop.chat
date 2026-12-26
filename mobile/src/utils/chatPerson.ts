// Words for "who you are talking to" in the chat window. Pure: no native imports.
// The facts are the Discover card's, and only those (design:
// docs/design/2026-12-25-chat-window-who-claude-design-prompt.md).
import {distanceLabel, saidFacts} from './personFacts';
import {starsFromStored} from './ratingDisplay';

export interface ChatPersonFacts {
  username: string;
  ageRange?: string | null;
  gender?: string | null;
  matchPercentage?: number | null;
  distance?: number | null;
  distanceBand?: 'under10' | 'under50' | 'under100' | 'over100' | null;
  lastActive?: string | Date | null;
  /** Stored form: the average times 100 (see starsFromStored). */
  averageRating?: number | null;
  ratingCount?: number | null;
  sharedInterests?: string[] | null;
}

/** Same window as the Discover card's dot: active in the last five minutes. */
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

/** The online dot. A person who hides their status has no `lastActive` at all. */
export function isOnlineNow(lastActive: ChatPersonFacts['lastActive'], now: number = Date.now()): boolean {
  if (!lastActive) return false;
  const at = new Date(lastActive).getTime();
  return Number.isFinite(at) && now - at < ONLINE_WINDOW_MS;
}

const matchText = (match: number | null | undefined) =>
  typeof match === 'number' && Number.isFinite(match) ? `${Math.round(match)}% match` : null;

/** The one line under the name in the header: "26-35 · Female · 60% match". */
export function headerLine(person: ChatPersonFacts): string {
  return [...saidFacts(person), matchText(person.matchPercentage)].filter(Boolean).join(' · ');
}

/** What a bot does, in place of a person's facts. */
export function botLine(username: string): string {
  if (/^triviabot$/i.test(username)) return 'Trivia games · always here';
  if (/^supportbot$/i.test(username)) return 'Help and feedback · always here';
  return 'Bot · always here';
}

/** The line under the name on the card: age range, gender, and where. */
export function cardWhere(person: ChatPersonFacts): string {
  return [...saidFacts(person), distanceLabel(person)].filter(Boolean).join(' · ');
}

export function ratingText(person: ChatPersonFacts): string {
  const count = person.ratingCount ?? 0;
  const stars = starsFromStored(person.averageRating);
  if (!count || !stars) return 'No ratings yet';
  return `${stars.toFixed(1)} from ${count} ${count === 1 ? 'rating' : 'ratings'}`;
}

/** The last line of the card that opens a new conversation. */
export function introHint(person: ChatPersonFacts): string {
  const shared = (person.sharedInterests ?? []).slice(0, 2);
  if (shared.length === 0) return 'Say hello.';
  return `You both like ${shared.join(' and ')}. Say hello.`;
}

/** What a screen reader says for the header, which is one button. */
export function headerLabel(person: ChatPersonFacts): string {
  const line = headerLine(person);
  return `${person.username}${line ? `, ${line.split(' · ').join(', ')}` : ''}. Show profile`;
}
