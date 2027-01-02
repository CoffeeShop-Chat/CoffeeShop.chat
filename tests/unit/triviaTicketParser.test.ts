import { describe, it, expect } from "vitest";
import { activeTriviaIndex, parseTriviaQuestion } from "@/components/chat/TriviaTicket";

// The exact format TriviaBot emits (server/triviaGameEngine.ts#formatQuestionMessage).
const SAMPLE = `Here's an easy question about Technology:

What company makes the iPhone?

1. Google
2. Samsung
3. Microsoft
4. Apple

Type the number (1-4) of your answer!`;

describe("parseTriviaQuestion", () => {
  it("parses a well-formed TriviaBot question", () => {
    const r = parseTriviaQuestion(SAMPLE);
    expect(r).not.toBeNull();
    expect(r!.difficulty).toBe("easy");
    expect(r!.interest).toBe("Technology");
    expect(r!.question).toBe("What company makes the iPhone?");
    expect(r!.options).toEqual(["Google", "Samsung", "Microsoft", "Apple"]);
  });

  it("returns null for a plain chat message", () => {
    expect(parseTriviaQuestion("hey, how's it going?")).toBeNull();
  });

  it("returns null for a user's numeric answer", () => {
    expect(parseTriviaQuestion("3")).toBeNull();
  });

  it("returns null when there are fewer than two options", () => {
    expect(parseTriviaQuestion("Here's a hard question about Music:\n\nName a note.\n\n1. C")).toBeNull();
  });

  it("returns null for null/empty content", () => {
    expect(parseTriviaQuestion(null)).toBeNull();
    expect(parseTriviaQuestion(undefined)).toBeNull();
    expect(parseTriviaQuestion("")).toBeNull();
  });

  it("handles the 'an' article, lowercases difficulty, trims interest", () => {
    const r = parseTriviaQuestion("Here's an Easy question about  Food  :\n\nPick one.\n\n1. A\n2. B");
    expect(r).not.toBeNull();
    expect(r!.difficulty).toBe("easy");
    expect(r!.interest).toBe("Food");
    expect(r!.options).toEqual(["A", "B"]);
  });
});

it("keeps a question available after help and stats, and closes it on answer or skip", () => {
  const bot = (content: string) => ({ senderId: "bot", content });
  const me = (content: string) => ({ senderId: "player", content });
  const thread = [bot(SAMPLE), me("help"), bot("Commands"), me("stats"), bot("Score")];
  expect(activeTriviaIndex(thread, "bot")).toBe(0);
  expect(activeTriviaIndex([...thread, me("play science"), bot("Already playing")], "bot")).toBe(0);
  for (const answer of ["4", "Apple", "skip", "stop", "restart"]) {
    expect(activeTriviaIndex([...thread, me(answer)], "bot")).toBe(-1);
  }
  expect(activeTriviaIndex([...thread, me("skip"), bot(SAMPLE)], "bot")).toBe(6);
});
