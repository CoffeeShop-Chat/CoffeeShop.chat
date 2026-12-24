import {isBot} from '@utils/botUtils';

export type UserAction = 'message' | 'challenge' | 'rate' | 'report' | 'ignore';

const EVERY_ACTION: UserAction[] = ['message', 'challenge', 'rate', 'report', 'ignore'];

/**
 * What the dialog offers for this account, in display order. TriviaBot and
 * SupportBot are not people: there is nobody to duel, rate, report or ignore,
 * so they get only a message.
 */
export function actionsFor(username: string): UserAction[] {
  return isBot(username) ? ['message'] : EVERY_ACTION;
}

/**
 * True when a message is the only thing on offer (the two bots). A dialog with
 * one choice is a wasted tap, so the caller opens the chat straight away.
 */
export function opensChatDirectly(username: string): boolean {
  const actions = actionsFor(username);
  return actions.length === 1 && actions[0] === 'message';
}

/** Distance in the words the Discover card uses. */
function distanceText(distance?: number | null): string {
  if (!distance) return 'Location not set';
  if (distance < 1) return `${Math.round(distance * 1000)}m away`;
  if (distance < 10) return `${distance.toFixed(1)}km away`;
  return `${Math.round(distance)}km away`;
}

/** The line under the name in the sheet: who this is, as the card says it. */
export function personSummary(person: {
  ageRange?: string | null;
  gender?: string | null;
  distance?: number | null;
}): string {
  return [person.ageRange, person.gender, distanceText(person.distance)]
    .filter(Boolean)
    .join(' · ');
}

/** The interests the sheet shows (as the card: four at most, no repeats). */
export function shownInterests(interests: string[] | null | undefined): {
  shown: string[];
  more: number;
} {
  const unique = Array.from(new Set(interests ?? []));
  return {shown: unique.slice(0, 4), more: Math.max(0, unique.length - 4)};
}

/**
 * Does letting go of the sheet close it? After a long enough drag down, or a
 * quick flick down; never on an upward movement. `dy` in px, `vy` in px/ms.
 */
export function shouldDismissSheet(dy: number, vy: number): boolean {
  return dy > 0 && (dy >= 100 || vy >= 0.8);
}

