// server/triviaBotSession.ts
// Pure helpers for TriviaBot's handling of a message that arrives when the user
// has no ACTIVE game session. Extracted from the WebSocket handler so the
// discriminator between "your round expired" and the generic welcome prompt is
// unit-testable without a live socket.

import type { TriviaGameSession } from '@shared/schema';
import { SESSION_IDLE_HOURS } from './triviaConfig';

// The user-facing reply when a late answer lands on a round that the idle sweep
// already expired. Interpolates the configured window so it can't drift.
export const expiredRoundReply =
  `That trivia round expired — rounds end after ${SESSION_IDLE_HOURS} hours of inactivity, ` +
  `so I couldn't score that answer. Type "play" to start a fresh game!`;

/**
 * Decide whether a message with no active session should get the "round
 * expired" explanation instead of the generic prompt.
 *
 * True only when ALL hold:
 *  - the message is a bare answer digit (1–9) — i.e. it looks like an answer
 *    attempt, not idle chatter;
 *  - the user's most recent session was ENDED BY THE IDLE SWEEP
 *    (status='expired'), NOT by the user themselves ('completed' via stop /
 *    quit / restart) — otherwise "expired" would be a false claim;
 *  - that session still carries a pending question, so "I couldn't score that
 *    answer" is truthful.
 *
 * The status gate is the key discriminator: currentQuestionId alone is never
 * cleared, so it stays truthy on user-ended sessions forever and cannot tell
 * an abandoned round apart from a finished one.
 */
export function isLateAnswerToExpiredRound(
  messageContent: string,
  lastSession: Pick<TriviaGameSession, 'status' | 'currentQuestionId'> | undefined,
): boolean {
  if (!/^[1-9]$/.test(messageContent)) return false;
  return lastSession?.status === 'expired' && !!lastSession.currentQuestionId;
}
