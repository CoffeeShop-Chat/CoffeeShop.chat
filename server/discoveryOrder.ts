// The order of the people list. Pure: no database, no clock of its own.
//
// It used to be fixed (badge, match, distance), so someone who stays in one
// area met the same people every day. People with a similar match are now
// shuffled once a day, differently for each viewer, and nothing is stored.
// Exact distance never influences the order: the order would reveal it.
// Design: docs/superpowers/specs/2026-12-25-discovery-variety-design.md

/** People (without the two bots) on the first page. */
export const FIRST_PAGE_PEOPLE = 48;
const BEST_PLACES = 30;
const NEWCOMER_PLACES = 10;
const RANDOM_PLACES = 8;
// On the mixed first page: this many of the best, then this many others.
const BEST_RUN = 5;
const OTHER_RUN = 3;
const STRONG_MATCH = 30;
const BADGE_SHIFT = 0.25;
const DAY_MS = 86_400_000;

export interface Orderable {
  id: string;
  matchPercentage: number;
  hasBadge: boolean;
  isNewcomer: boolean;
}

/** The first day is skipped, so a fresh spam account gets no reserved place. */
export function isNewcomer(createdMs: number | null, now = Date.now()): boolean {
  if (createdMs == null) return false;
  const age = now - createdMs;
  return age >= DAY_MS && age <= 7 * DAY_MS;
}

/** Same viewer, same UTC day, same seed. */
export function dailySeed(viewerId: string, now = Date.now()): string {
  return `${new Date(now).toISOString().slice(0, 10)}|${viewerId}`;
}

// FNV-1a with a final mix, as a number from 0 up to 1. Not for security.
function shuffleKey(seed: string, id: string): number {
  let h = 0x811c9dc5;
  for (const text of [seed, "|", id]) {
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x1_0000_0000;
}

function matchGroup(percentage: number): number {
  if (percentage >= STRONG_MATCH) return 0;
  return percentage > 0 ? 1 : 2;
}

function sortByKey<T extends Orderable>(people: T[], key: (person: T) => number): T[] {
  return people
    .map((person) => ({ person, key: key(person) }))
    .sort((a, b) => a.key - b.key || (a.person.id < b.person.id ? -1 : 1))
    .map((entry) => entry.person);
}

/** Better match groups first; a daily shuffle inside each. A badge moves a
 *  person up inside their group only. */
export function orderPeople<T extends Orderable>(people: T[], seed: string): T[] {
  // The shuffle key stays within -0.25 to 1, so groups two apart never touch.
  return sortByKey(people, (person) =>
    matchGroup(person.matchPercentage) * 2 + shuffleKey(seed, person.id) - (person.hasBadge ? BADGE_SHIFT : 0));
}

/** Reserve part of the first page for newcomers and random people, so that
 *  the best matches do not take every place. Expects `orderPeople` output. */
export function mixFirstPage<T extends Orderable>(ordered: T[], seed: string): T[] {
  if (ordered.length <= FIRST_PAGE_PEOPLE) return ordered;
  const rest = ordered.slice(BEST_PLACES);
  const byChance = sortByKey(rest, (person) => shuffleKey(`${seed}|others`, person.id));
  const chosen = new Set(byChance.filter((person) => person.isNewcomer).slice(0, NEWCOMER_PLACES));
  let random = 0;
  for (const person of byChance) {
    if (random === RANDOM_PLACES) break;
    if (chosen.has(person)) continue;
    chosen.add(person);
    random++;
  }
  // Places no newcomer took go to the next best matches.
  const remaining = rest.filter((person) => !chosen.has(person));
  const spare = FIRST_PAGE_PEOPLE - BEST_PLACES - chosen.size;
  const best = [...ordered.slice(0, BEST_PLACES), ...remaining.slice(0, spare)];
  const others = byChance.filter((person) => chosen.has(person));

  const page: T[] = [];
  while (best.length || others.length) {
    page.push(...best.splice(0, BEST_RUN), ...others.splice(0, OTHER_RUN));
  }
  return [...page, ...remaining.slice(spare)];
}
