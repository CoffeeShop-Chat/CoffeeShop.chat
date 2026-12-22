/**
 * Founder decision 2026-12-22: run Codex's 1,740 'ai:codex' questions and its
 * 93 unapplied fix proposals through the two-Claude-model check. These pure
 * rules decide what each outcome does to a production row.
 */
import { describe, it, expect } from "vitest";
import { sourceCheckUpdate, parseProposals, proposalUpdate, readCheckLog } from "../../server/ai/claudeCheck";

describe("sourceCheckUpdate", () => {
  it("both models approve: stays live, relabelled as checked", () => {
    expect(sourceCheckUpdate("publish")).toEqual({ source: "ai:consensus" });
  });
  it("both reject: taken out of play", () => {
    expect(sourceCheckUpdate("reject")).toEqual({ status: "rejected", isActive: false });
  });
  it("split or weak: queued for a human", () => {
    expect(sourceCheckUpdate("keep")).toEqual({ status: "pending_review" });
  });
});

const header = "number,id,interest,difficulty,question,answer,alternatives,decision,type,note,proposal,proposed_key,proposed_alternatives";
const row = (o: Record<string, string>) =>
  [o.number ?? "1", o.id ?? "bca687dd-52e4-48dd-b790-107e6b9944ab", "Politics", "hard", '"Old q?"', "Old", '"[]"', "Revise", "Premise", '"note"',
   `"${(o.proposal ?? "Who led the Peoples Temple, \"\"in 1978\"\"?").replace(/^"|"$/g, "")}"`, o.key ?? "Jim Jones", `"${(o.alts ?? '["David Koresh","Marshall Applewhite","Charles Manson"]').replace(/"/g, '""')}"`].join(",");

describe("parseProposals", () => {
  it("reads id, proposed wording, answer and three wrong answers (quotes and BOM handled)", () => {
    const [p] = parseProposals("﻿" + header + "\n" + row({}));
    expect(p).toEqual({
      id: "bca687dd-52e4-48dd-b790-107e6b9944ab",
      interest: "Politics", difficulty: "hard",
      question: 'Who led the Peoples Temple, "in 1978"?',
      correctAnswer: "Jim Jones",
      wrongAnswers: ["David Koresh", "Marshall Applewhite", "Charles Manson"],
    });
  });
  it("skips rows that are not usable as a question", () => {
    const bad = [
      row({ number: "2", key: "" }),
      row({ number: "3", alts: '["Only one"]' }),
      row({ number: "4", alts: '["Jim Jones","B","C"]' }),
      row({ number: "5", id: "not-a-uuid" }),
    ].join("\n");
    expect(parseProposals(header + "\n" + bad)).toEqual([]);
  });
});

describe("proposalUpdate", () => {
  it("writes the new wording, answers and a fresh duplicate fingerprint", () => {
    const u = proposalUpdate({ id: "x", interest: "Politics", difficulty: "hard", question: "Who?", correctAnswer: "A", wrongAnswers: ["B", "C", "D"] });
    expect(u.question).toBe("Who?");
    expect(u.correctAnswer).toBe("A");
    expect(u.wrongAnswers).toEqual(["B", "C", "D"]);
    expect(u.normalizedHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("readCheckLog", () => {
  const v = (approve: boolean) => ({ approve, confidence: 0.9, issues: [] });
  it("marks decided items and keeps the verdicts of items whose write failed", () => {
    const lines = [
      JSON.stringify({ id: "a", decision: "publish", a: v(true), b: v(true), applied: true }),
      JSON.stringify({ id: "b", decision: "error", a: v(true), b: v(false), message: "Failed query" }),
      JSON.stringify({ id: "c", decision: "error", message: "claude CLI timed out" }),
      "",
    ];
    const { decided, prior } = readCheckLog(lines);
    expect([...decided]).toEqual(["a"]);
    expect(prior.get("b")).toEqual({ a: v(true), b: v(false) });
    expect(prior.has("c")).toBe(false); // no verdicts: ask the models again
  });
  it("a later success settles an item that failed before", () => {
    const lines = [
      JSON.stringify({ id: "b", decision: "error", a: v(true), b: v(true) }),
      JSON.stringify({ id: "b", decision: "publish", a: v(true), b: v(true), applied: true }),
    ];
    const { decided, prior } = readCheckLog(lines);
    expect(decided.has("b")).toBe(true);
    expect(prior.has("b")).toBe(false);
  });
});
