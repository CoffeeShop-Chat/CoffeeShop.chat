import { describe, it, expect } from "vitest";
import { makeClaudeProvider, makeCodexProvider, DIFFICULTY_AUDIENCE, WORLD_AUDIENCE, type CliRunner } from "../../server/ai/cliProviders";

function fakeRunner(outputs: string[]): CliRunner {
  let i = 0;
  return async () => outputs[Math.min(i++, outputs.length - 1)];
}
const candidates = JSON.stringify([{ interest: "Gaming", difficulty: "easy", question: "Who makes Mario?", correctAnswer: "Nintendo", wrongAnswers: ["Sony","Sega","Microsoft"] }]);
const verdict = JSON.stringify([{ approve: true, confidence: 0.9, issues: [] }]);

function recordingRunner(output: string, prompts: string[]): CliRunner {
  return async (prompt) => { prompts.push(prompt); return output; };
}

describe("prompts say who each difficulty is for (QC 2026-12-11/16)", () => {
  it("generation states the audience and forbids joke wrong answers", async () => {
    const prompts: string[] = [];
    await makeClaudeProvider(recordingRunner(candidates, prompts)).generate({ interest: "Philosophy", difficulty: "medium", count: 5 });
    expect(prompts[0]).toContain(DIFFICULTY_AUDIENCE.medium);
    expect(prompts[0]).toMatch(/never silly or joke options/);
  });
  it("the checker judges difficulty against the same audience", async () => {
    const prompts: string[] = [];
    await makeClaudeProvider(recordingRunner(verdict, prompts)).verify({ interest: "Philosophy", difficulty: "hard", question: "q", correctAnswer: "a", wrongAnswers: ["b", "c", "d"] });
    expect(prompts[0]).toContain(DIFFICULTY_AUDIENCE.hard);
  });
  it("has an audience for every difficulty, and none of them is a specialist", () => {
    expect(Object.keys(DIFFICULTY_AUDIENCE).sort()).toEqual(["easy", "hard", "medium"]);
    for (const text of Object.values(DIFFICULTY_AUDIENCE)) expect(text).toMatch(/not .*special/i);
  });
});

describe("CLI providers", () => {
  it("claude provider generates from CLI stdout (parsing .result envelope)", async () => {
    const envelope = JSON.stringify({ type: "result", result: candidates });
    const p = makeClaudeProvider(fakeRunner([envelope]));
    const out = await p.generate({ interest: "Gaming", difficulty: "easy", count: 1 });
    expect(out[0].correctAnswer).toBe("Nintendo");
  });
  it("claude provider applies a custom name + model override (claude-dual support)", async () => {
    const envelope = JSON.stringify({ type: "result", result: candidates });
    const p = makeClaudeProvider(fakeRunner([envelope]), { model: "opus", name: "claude-opus" });
    expect(p.name).toBe("claude-opus");
    const out = await p.generate({ interest: "Gaming", difficulty: "easy", count: 1 });
    expect(out[0].correctAnswer).toBe("Nintendo");
  });
  it("codex provider generates from raw stdout", async () => {
    const p = makeCodexProvider(fakeRunner([`chatter\n${candidates}\nbye`]));
    const out = await p.generate({ interest: "Gaming", difficulty: "easy", count: 1 });
    expect(out).toHaveLength(1);
  });
  it("verify returns a structured verdict", async () => {
    const p = makeCodexProvider(fakeRunner([verdict]));
    const v = await p.verify({ interest: "Gaming", difficulty: "easy", question: "q", correctAnswer: "a", wrongAnswers: ["b","c","d"] });
    expect(v.approve).toBe(true);
    expect(v.confidence).toBe(0.9);
  });
  it("verify defends against malformed output", async () => {
    const p = makeCodexProvider(fakeRunner(["[{}]"]));
    const v = await p.verify({ interest: "Gaming", difficulty: "easy", question: "q", correctAnswer: "a", wrongAnswers: ["b","c","d"] });
    expect(v.approve).toBe(false);
    expect(v.confidence).toBe(0);
    expect(Array.isArray(v.issues)).toBe(true);
  });
});

describe("prompts say the players are all over the world (2026-12-31)", () => {
  it("tells the author and the checker", async () => {
    const prompts: string[] = [];
    await makeClaudeProvider(recordingRunner(candidates, prompts)).generate({ interest: "Sports", difficulty: "easy", count: 5 });
    await makeClaudeProvider(recordingRunner(verdict, prompts)).verify({ interest: "Sports", difficulty: "easy", question: "q", correctAnswer: "a", wrongAnswers: ["b", "c", "d"] });
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) expect(prompt).toContain(WORLD_AUDIENCE);
    expect(prompts[0]).toContain('"football", never "soccer"');
    expect(prompts[1]).toMatch(/Do not approve a question that is fair only for people from one country/);
  });
});
