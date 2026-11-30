// server/badgeConfig.ts
// Tunable trivia-badge thresholds. Criteria are evaluated at READ time
// (server/badges.ts), so changing any of these takes effect immediately —
// no migration, no recompute job.

import { intEnv, floatEnv } from './envConfig';

// A badge in category C is ACTIVE iff: answerCount >= BADGE_MIN_ANSWERS,
// accuracy >= BADGE_MIN_ACCURACY, lastQualifyingDuelAt within the window,
// and the holder is registered.
export const BADGE_MIN_ANSWERS = intEnv('BADGE_MIN_ANSWERS', 100);
export const BADGE_MIN_ACCURACY = floatEnv('BADGE_MIN_ACCURACY', 0.8);
export const BADGE_ACTIVE_WINDOW_DAYS = intEnv('BADGE_ACTIVE_WINDOW_DAYS', 30);
export const BADGE_ACTIVE_WINDOW_MS = BADGE_ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
