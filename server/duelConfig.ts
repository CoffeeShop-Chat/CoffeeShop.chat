// server/duelConfig.ts
// Tunable Trivia Duel parameters. Env-overridable so they can be A/B tested
// in production without a redeploy (see spec §7.4). Keep all magic numbers here.

import { intEnv } from './envConfig';

export const DUEL_QUESTION_COUNT = intEnv('DUEL_QUESTION_COUNT', 7);
export const DUEL_QUESTION_TIMER_MS = intEnv('DUEL_QUESTION_TIMER_SECONDS', 15) * 1000;
export const DUEL_TURN_WINDOW_MS = intEnv('DUEL_TURN_WINDOW_HOURS', 24) * 60 * 60 * 1000;

// Scoring: a correct answer earns BASE plus up to SPEED_BONUS scaled by how much
// of the timer remained when answered. Wrong/timeout = 0.
export const DUEL_BASE_POINTS = intEnv('DUEL_BASE_POINTS', 100);
export const DUEL_SPEED_BONUS = intEnv('DUEL_SPEED_BONUS', 25);
export const DUEL_FULL_BONUS_MS = Math.max(0, intEnv('DUEL_FULL_BONUS_MS', 3000));

// Glicko-2 seed values for a brand-new player (spec §4.5).
export const GLICKO_DEFAULT_RATING = intEnv('GLICKO_DEFAULT_RATING', 1500);
export const GLICKO_DEFAULT_RD = intEnv('GLICKO_DEFAULT_RD', 350);
export const GLICKO_DEFAULT_VOL = 0.06; // glicko2 library default volatility

// Matchmaking: how close in rating an opponent must be. The band widens with the
// searching player's rating deviation so uncertain players still find a match.
export const MATCHMAKING_BASE_BAND = intEnv('MATCHMAKING_BASE_BAND', 150);

// Anti-spam: max simultaneously-open (non-terminal) duels one player may have
// against the SAME opponent. Stops challenge/notification flooding. Bot
// (practice) duels are exempt.
export const DUEL_MAX_OPEN_PER_OPPONENT = intEnv('DUEL_MAX_OPEN_PER_OPPONENT', 3);
