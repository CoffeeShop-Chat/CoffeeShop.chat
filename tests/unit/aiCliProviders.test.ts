import { describe, it, expect } from "vitest";
import { makeClaudeProvider, makeCodexProvider, type CliRunner } from "../../server/ai/cliProviders";

function fakeRunner(outputs: string[]): CliRunner {
  let i = 0;
  return async () => outputs[Math.min(i++, outputs.length - 1)];
}
const candidates = JSON.stringify([{ interest: "Gaming", difficulty: "easy", question: "Who makes Mario?", correctAnswer: "Nintendo", wrongAnswers: ["Sony","Sega","Microsoft"] }]);
const verdict = JSON.stringify([{ approve: true, confidence: 0.9, issues: [] }]);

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
