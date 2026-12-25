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

/**
 * Distance in words. `null`/`undefined` means the server had nothing to measure
 * (one of the two people has no GPS position): "Location not set".
 * 0 is a real distance: the server measures on a grid of about 1 km, so two
 * people in the same square are 0 km apart. It used to be read as "no location",
 * and anything under 1 km was printed in metres the grid cannot give.
 */
export function distanceLabel(distance?: number | null): string {
  if (distance === null || distance === undefined) return 'Location not set';
  if (distance < 1) return 'Less than 1km away';
  if (distance < 10) return `${distance.toFixed(1)}km away`;
  return `${Math.round(distance)}km away`;
}
