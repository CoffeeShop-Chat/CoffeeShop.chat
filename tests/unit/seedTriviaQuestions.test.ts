import { describe, it, expect, vi } from "vitest";

// The seed module imports storage (and through it the DB driver); this test
// only reads the question array, so stub storage out — no database needed.
vi.mock("../../server/storage", () => ({ storage: {} }));

import { sampleQuestions } from "../../server/seedTriviaQuestions";
import { INTERESTS, DIFFICULTIES } from "@shared/constants";

describe("built-in trivia seed", () => {
  it.each(INTERESTS.map((i) => [i]))(
    "covers %s with at least 15 questions across all three difficulties",
    (interest) => {
      const rows = sampleQuestions.filter((q) => q.interest === interest);
      expect(rows.length).toBeGreaterThanOrEqual(15);
      const difficulties = new Set(rows.map((q) => q.difficulty));
      for (const d of DIFFICULTIES) {
        expect(difficulties.has(d)).toBe(true);
      }
    },
  );

  it("only uses known interests and difficulties", () => {
    for (const q of sampleQuestions) {
      expect(INTERESTS as readonly string[]).toContain(q.interest);
      expect(DIFFICULTIES as readonly string[]).toContain(q.difficulty);
    }
  });

  it("gives every question 3 distinct wrong answers, none equal to the correct one", () => {
    for (const q of sampleQuestions) {
      const label = `${q.interest}: ${q.question}`;
      expect(q.wrongAnswers, label).toHaveLength(3);
      expect(new Set(q.wrongAnswers).size, label).toBe(3);
      expect(q.wrongAnswers, label).not.toContain(q.correctAnswer);
    }
  });

  it("has no repeated question text", () => {
    const texts = sampleQuestions.map((q) => q.question.trim().toLowerCase());
    expect(new Set(texts).size).toBe(texts.length);
  });
});
