/**
 * Mobile mirror of shared/constants.ts values needed at runtime by RN
 * components. The `@shared/*` babel alias (see mobile/babel.config.js)
 * points at this `src/types` dir, not the repo-root `shared/` folder, so
 * any value (non-type-only) import from `@shared/constants` must have a
 * physically-present counterpart here — same pattern already used for
 * INTERESTS/AGE_RANGES/GENDERS in `./schema.ts`. Keep in sync with
 * shared/constants.ts.
 */

// Badge display names, one per interest category. Display-layer ONLY — the
// API always carries the `interest` key; renaming a badge is an edit here.
export const BADGE_NAMES: Record<string, string> = {
  Technology: 'Tech Genius',
  Sports: 'Sports Legend',
  Science: 'Science Guru',
  Philosophy: 'Philosophy Sage',
  Politics: 'Politics Pundit',
  Gaming: 'Gaming Master',
  Music: 'Music Maestro',
  Art: 'Art Connoisseur',
  Literature: 'Literature Laureate',
  Movies: 'Movie Buff',
  Travel: 'Globe Trotter',
  Food: 'Food Aficionado',
  Fitness: 'Fitness Champion',
  Photography: 'Photography Pro',
  Anime: 'Anime Otaku',
};
