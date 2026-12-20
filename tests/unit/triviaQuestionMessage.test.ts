import { describe, it, expect } from "vitest";
import { TriviaGameEngine } from "../../server/triviaGameEngine";

// "Here's a easy question" (found by a local multi-user test, 2026-12-16).
const msg = (difficulty: string) =>
  TriviaGameEngine.formatQuestionMessage({ question: "Q?", answers: ["a", "b", "c", "d"], difficulty, interest: "Music" });

describe("TriviaBot question message", () => {
  it("uses 'an' before easy", () => {
    expect(msg("easy")).toMatch(/^Here's an easy question about Music:/);
  });
  it("uses 'a' before medium and hard", () => {
    expect(msg("medium")).toMatch(/^Here's a medium question/);
    expect(msg("hard")).toMatch(/^Here's a hard question/);
  });
});
