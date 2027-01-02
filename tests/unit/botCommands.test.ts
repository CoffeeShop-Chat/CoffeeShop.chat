import { describe, expect, it } from "vitest";
import { FAQ_TOPICS, midGameCommand, parseSupportCommand } from "../../server/botCommands";
import { FAQ_ENTRIES } from "../../server/seedSupportFaqs";
import { rankFaqs } from "../../server/supportSearch";
import { TriviaGameEngine } from "../../server/triviaGameEngine";

describe("SupportBot commands", () => {
  it.each([
    "report bug: the send button is grey", "Report a bug: the send button is grey", "report bug the send button is grey",
    "bug: the send button is grey", "Bug report - the send button is grey", "report the bug: the send button is grey",
  ])("files %j as a bug with only the description", text => {
    expect(parseSupportCommand(text)).toEqual({ kind: "bug", description: "the send button is grey" });
  });
  it.each(["request feature: pin a chat", "feature request: pin a chat", "suggest a feature: pin a chat", "feature: pin a chat", "request a new feature pin a chat"])(
    "files %j as a feature request", text => {
      expect(parseSupportCommand(text)).toEqual({ kind: "feature", description: "pin a chat" });
    });
  it.each(["report bug", "report a bug", "report bug:"])("asks for a description after %j", text => {
    expect(parseSupportCommand(text)).toEqual({ kind: "bug", description: "" });
  });
  it.each(["How do I report a bug?", "where can I report bugs"])("explains how for %j", text => {
    expect(parseSupportCommand(text)).toEqual({ kind: "howToReport" });
  });
  it.each(["How do I report a user?", "is there a bug in duels", "what features are there"])("searches for %j", text => {
    expect(parseSupportCommand(text)).toEqual({ kind: "question" });
  });
  it("keeps every line of a long report", () => {
    expect(parseSupportCommand("report bug: first line\nsecond line")).toEqual({ kind: "bug", description: "first line\nsecond line" });
  });
  it("knows every topic its own FAQ menu names, and each has questions", () => {
    for (const category of FAQ_TOPICS) {
      expect(parseSupportCommand(category)).toEqual({ kind: "topic", category });
      expect(FAQ_ENTRIES.some(f => f.category === category), category).toBe(true);
    }
  });
  it("answers each question it lists with that question's own answer", () => {
    for (const faq of FAQ_ENTRIES) {
      expect(parseSupportCommand(faq.question).kind, faq.question).toBe("question");
      expect(rankFaqs(faq.question, FAQ_ENTRIES as any)[0]?.question).toBe(faq.question);
    }
  });
  it("answers a greeting and thanks", () => {
    expect(parseSupportCommand("Hello!").kind).toBe("help");
    expect(parseSupportCommand("thank you.").kind).toBe("thanks");
  });
});

describe("SupportBot advice", () => {
  // Signing out deletes an account without an email, and clearing cookies
  // loses it. Two answers recommended exactly that until 2026-12-31.
  it("never tells people to sign out or clear cookies as a fix", () => {
    for (const { question, answer } of FAQ_ENTRIES) {
      expect(answer, question).not.toMatch(/try logging out|\) clear your|log out and back in/i);
    }
    for (const question of ["The app won't load. What should I do?", "I can't send messages. Help!"]) {
      expect(FAQ_ENTRIES.find(f => f.question === question)!.answer).toMatch(/unless you have linked an email/);
    }
  });
});

describe("TriviaBot during a game", () => {
  const options = ["Play", "Restart", "2 Fast 2 Furious", "Toy Story"];
  it("does not take a command for an answer", () => {
    expect(midGameCommand("restart", ["A", "B"])).toBe("restart");
    expect(midGameCommand("New game", ["A", "B"])).toBe("restart");
    for (const text of ["play", "start", "yes", "play science", "play all"]) expect(midGameCommand(text, ["A", "B"])).toBe("play");
    for (const text of ["2", "Toy Story", "playing cards"]) expect(midGameCommand(text, ["A", "B"])).toBeNull();
  });
  it("takes it for an answer when it is one of the options", () => {
    expect(midGameCommand("play", options)).toBeNull();
    expect(midGameCommand("Restart", options)).toBeNull();
  });
  it("reads a typed answer that starts with a digit as that answer", () => {
    expect(TriviaGameEngine.parseAnswer("2 fast 2 furious", options)).toBe("2 Fast 2 Furious");
    expect(TriviaGameEngine.parseAnswer(" 4 ", options)).toBe("Toy Story");
    expect(TriviaGameEngine.parseAnswer("4.", options)).toBe("Toy Story");
    expect(TriviaGameEngine.parseAnswer("3", ["1", "2", "3", "4"])).toBe("3");
    // The number names an option even when another option is that number.
    expect(TriviaGameEngine.parseAnswer("3", ["3", "5", "7", "9"])).toBe("7");
  });
  it("reads Bengali digits like the others", () => {
    expect(TriviaGameEngine.parseAnswer("২", options)).toBe("Restart");
    expect(TriviaGameEngine.parseAnswer("৪।", options)).toBe("Toy Story");
    expect(TriviaGameEngine.parseAnswer("৫", ["3", "5", "7", "9"])).toBe("5");
  });
  it("finds no answer in a message that names none of the options", () => {
    for (const text of ["5", "0", "-1", "", "hint", "ok?", "4 weddings", "৭", "22", "1 2"]) {
      expect(TriviaGameEngine.parseAnswer(text, options), text).toBeNull();
    }
    expect(TriviaGameEngine.parseAnswer("4", ["True", "False"])).toBeNull();
  });
});
