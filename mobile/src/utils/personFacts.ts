// The facts shown about another person, in the same words wherever they appear
// (the Discover card, the person sheet). Pure: no native imports.

/** A stored choice that means "I would rather not say"; never printed. */
const UNSAID = /^prefer not to say$/i;

/** Age range and gender as chosen, leaving out whatever was not said.
 *  A person who chose "Prefer not to say" twice was shown as
 *  "Prefer not to say, Prefer not to say" (launch test, 2026-12-25). */
export function saidFacts(person: {ageRange?: string | null; gender?: string | null}): string[] {
  return [person.ageRange, person.gender].filter(
    (value): value is string => !!value && !UNSAID.test(value.trim()),
  );
}

type DistanceBand = 'under10' | 'under50' | 'under100' | 'over100';

const DISTANCE_LABELS: Record<DistanceBand, string> = {
  under10: 'under 10 km',
  under50: '10–50 km',
  under100: '50–100 km',
  over100: 'over 100 km',
};

/**
 * Distance as a broad range, or null when there is nothing to say (one of the
 * two people has no position). The server sends the range on purpose, never the
 * distance. A server older than the ranges sends only a number of km: show the
 * range it falls in, not the number.
 */
export function distanceLabel(person: {
  distanceBand?: DistanceBand | null;
  distance?: number | null;
}): string | null {
  if (person.distanceBand !== undefined) {
    return person.distanceBand ? DISTANCE_LABELS[person.distanceBand] ?? null : null;
  }
  const km = person.distance;
  if (km === null || km === undefined) return null;
  if (km <= 10) return DISTANCE_LABELS.under10;
  if (km <= 50) return DISTANCE_LABELS.under50;
  return km <= 100 ? DISTANCE_LABELS.under100 : DISTANCE_LABELS.over100;
}
