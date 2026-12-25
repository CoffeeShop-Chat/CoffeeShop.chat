// How the people list is arranged and worded. Pure, so it is tested without a page.
// Design: https://claude.ai/artifact/1kAn1c9m7pnoQZe5mXrMya
import type { UserWithInterests } from '@shared/schema';
import { isBot, peopleCount } from '@/lib/botUtils';

export interface PeoplePage {
  users: UserWithInterests[];
  pagination: { page: number; total: number; hasNext: boolean };
}

const DISTANCE_LABELS = {
  under10: 'under 10 km',
  under50: '10–50 km',
  under100: '50–100 km',
  over100: 'over 100 km',
} as const;

/** The server sends a broad range on purpose, never the distance itself. */
export function distanceLabel(band: UserWithInterests['distanceBand']): string | null {
  return band ? DISTANCE_LABELS[band] ?? null : null;
}

/** Join the loaded pages. Someone can move between pages while they load, so
 *  each person is kept once, at their first place. */
export function arrangePeople(pages: readonly PeoplePage[]) {
  const seen = new Set<string>();
  const users = pages.flatMap((page) => page.users).filter((u) => !seen.has(u.id) && !!seen.add(u.id));
  const around = users.filter((u) => u.section === 'around');
  const nearby = users.filter((u) => u.section !== 'around');
  const bots = nearby.filter((u) => isBot(u.username)).length;
  const total = pages[0]?.pagination.total ?? 0;
  return {
    nearby,
    around,
    // Everyone nearby, not only the pages loaded so far.
    nearbyCount: Math.max(peopleCount(nearby), total - bots - around.length),
  };
}

export function peopleLabel(count: number): string {
  return `${count} ${count === 1 ? 'person' : 'people'}`;
}
