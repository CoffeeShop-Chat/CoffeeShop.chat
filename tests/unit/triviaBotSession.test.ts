import { describe, it, expect } from "vitest";
import { isLateAnswerToExpiredRound, expiredRoundReply } from "../../server/triviaBotSession";

type S = Parameters<typeof isLateAnswerToExpiredRound>[1];
const session = (status: string, currentQuestionId: string | null): S =>
  ({ status, currentQuestionId } as S);

describe("isLateAnswerToExpiredRound", () => {
  const QID = "q-123";

  it("is true for a digit answer to a sweep-expired round with a pending question", () => {
    expect(isLateAnswerToExpiredRound("3", session("expired", QID))).toBe(true);
  });

  it("is FALSE when the user ended the round themselves (status='completed')", () => {
    // The reported false positive: user types "stop" (endGameSession →
    // 'completed', currentQuestionId never cleared), then "3" two minutes
    // later. Claiming the round "expired" would be untrue.
    expect(isLateAnswerToExpiredRound("3", session("completed", QID))).toBe(false);
  });

  it("is false when there is no prior session", () => {
    expect(isLateAnswerToExpiredRound("3", undefined)).toBe(false);
  });

  it("is false for an expired session that never had a question served", () => {
    expect(isLateAnswerToExpiredRound("3", session("expired", null))).toBe(false);
  });

  it("is false for a non-digit message even against an expired round", () => {
    expect(isLateAnswerToExpiredRound("hi", session("expired", QID))).toBe(false);
    expect(isLateAnswerToExpiredRound("play", session("expired", QID))).toBe(false);
  });

  it("is false for an active session (belt-and-suspenders — the caller only reaches here with no active session)", () => {
    expect(isLateAnswerToExpiredRound("3", session("active", QID))).toBe(false);
  });

  it("accepts any bare single digit 1-9 as answer-shaped", () => {
    for (const d of ["1", "2", "3", "4", "5", "9"]) {
      expect(isLateAnswerToExpiredRound(d, session("expired", QID))).toBe(true);
    }
    // Multi-digit / non-1-9 are not bare answer digits.
    expect(isLateAnswerToExpiredRound("10", session("expired", QID))).toBe(false);
    expect(isLateAnswerToExpiredRound("0", session("expired", QID))).toBe(false);
  });

  it("reply names the inactivity window and points to 'play'", () => {
    expect(expiredRoundReply).toMatch(/expired/i);
    expect(expiredRoundReply).toMatch(/\d+\s*hours/);
    expect(expiredRoundReply).toMatch(/play/i);
  });
});
