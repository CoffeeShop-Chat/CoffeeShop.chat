import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  createDuelRequestSchema,
  insertTriviaQuestionSchema,
  sendFriendRequestSchema,
  submitAnswerRequestSchema,
  triviaQuestionFiltersSchema,
  updateTriviaQuestionSchema,
} from "@shared/schema";

// Behaviour the routes rely on, pinned so a validation-library upgrade cannot
// change it silently. Written against Zod 3 and kept green across the Zod 4 move.

const validQuestion = {
  interest: "Technology",
  difficulty: "easy",
  question: "Which protocol does the web use for pages?",
  correctAnswer: "HTTP",
  wrongAnswers: ["FTP", "SMTP", "SSH"],
};

describe("trivia question schemas", () => {
  it("a new question defaults to active", () => {
    expect(insertTriviaQuestionSchema.parse(validQuestion).isActive).toBe(true);
  });

  it("a partial update carries ONLY the fields that were sent", () => {
    // PUT /api/admin/trivia/questions/:id writes every key of the parsed body.
    // If the insert-time default (isActive: true) leaked into an update, editing
    // the text of a deactivated question would silently re-activate it.
    const updates = updateTriviaQuestionSchema.parse({ question: "Which protocol serves web pages?" });
    expect(updates).toEqual({ question: "Which protocol serves web pages?" });
    expect(updates).not.toHaveProperty("isActive");
  });

  it("an empty update parses to an empty object", () => {
    expect(updateTriviaQuestionSchema.parse({})).toEqual({});
  });

  it("an update can still deactivate explicitly", () => {
    expect(updateTriviaQuestionSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });

  it("rejects a question with the wrong number of wrong answers", () => {
    expect(insertTriviaQuestionSchema.safeParse({ ...validQuestion, wrongAnswers: ["FTP"] }).success).toBe(false);
  });

  it("list filters default to all / page 1 / 50 per page", () => {
    expect(triviaQuestionFiltersSchema.parse({})).toEqual({ isActive: "all", page: "1", limit: "50" });
  });
});

describe("duel request schemas", () => {
  it("an empty create request allows a bot fallback but does not force one", () => {
    expect(createDuelRequestSchema.parse({})).toEqual({ allowBot: true, vsBot: false });
  });

  it("accepts a database-generated id and rejects junk", () => {
    const id = "3f2b8c1e-9a4d-4e7b-8c2a-5d6f7a8b9c0d";
    expect(submitAnswerRequestSchema.safeParse({ questionId: id, selectedAnswer: "x" }).success).toBe(true);
    expect(sendFriendRequestSchema.safeParse({ addresseeId: id }).success).toBe(true);
    expect(sendFriendRequestSchema.safeParse({ addresseeId: "not-a-uuid" }).success).toBe(false);
    expect(sendFriendRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("validation error shape", () => {
  it("exposes an issues array with a path and message per problem", () => {
    // The admin trivia endpoints return this array to the panel as `errors`.
    const result = insertTriviaQuestionSchema.safeParse({ ...validQuestion, question: "short" });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toBeInstanceOf(z.ZodError);
    expect(Array.isArray(result.error.issues)).toBe(true);
    expect(result.error.issues[0].path).toEqual(["question"]);
    expect(typeof result.error.issues[0].message).toBe("string");
  });
});
