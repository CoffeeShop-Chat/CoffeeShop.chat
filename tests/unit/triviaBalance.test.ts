import { describe, expect, it } from "vitest";
import { lopsidedTopics, mentionsUS } from "../../server/triviaBalance";

describe("trivia balance", () => {
  it.each([
    ["Which team won the World Series?", "Yankees"], ["How many U.S. senators are there?", "100"],
    ["Who was the first President of the United States?", "Washington"], ["How many points is a touchdown?", "6"],
  ])("counts %j", (question, answer) => expect(mentionsUS(question, answer)).toBe(true));
  it.each([
    ["Which South American country won the first football World Cup?", "Uruguay"],
    ["How many players are in a cricket team?", "11"], ["Which countries does the Amazon cross in Latin America?", "Brazil"],
  ])("does not count %j", (question, answer) => expect(mentionsUS(question, answer)).toBe(false));
  it("warns only about topics over the limit", () => {
    const row = (interest: string, question: string) => ({ interest, question, correctAnswer: "x" });
    const rows = [row("Sports", "NBA?"), row("Sports", "NFL?"), row("Sports", "Cricket?"), row("Food", "Rice?")];
    expect(lopsidedTopics(rows)).toEqual([{ interest: "Sports", share: 2 / 3 }]);
  });
});
