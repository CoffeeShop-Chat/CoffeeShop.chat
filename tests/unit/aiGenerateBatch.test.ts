import { describe, it, expect } from "vitest";
import { generateBatch } from "../../server/ai/generateBatch";
import type { QuestionProvider, RawCandidate } from "../../server/ai/questionProvider";

const good: RawCandidate = { interest: "Gaming", difficulty: "easy", question: "Who makes the Xbox?", correctAnswer: "Microsoft", wrongAnswers: ["Sony","Nintendo","Sega"] };
const malformed: RawCandidate = { ...good, question: "x", wrongAnswers: ["a","b"] as any };

function provider(name: string, gen: RawCandidate[], approve: boolean, conf: number): QuestionProvider {
  return { name, generate: async () => gen, verify: async () => ({ approve, confidence: conf, issues: [] }) };
}

describe("generateBatch", () => {
  it("publishes consensus-approved, drops malformed, dedups, records meta", async () => {
    const a = provider("claude", [good, malformed], true, 0.95);
    const b = provider("gpt", [good], true, 0.95);
    const seen = new Set<string>();
    const out = await generateBatch({ cells: [{ interest: "Gaming", difficulty: "easy", count: 2 }], providers: [a, b], isKnownHash: (h) => seen.has(h) });
    expect(out.length).toBe(1);
    expect(out[0].status).toBe("published");
    expect(out[0].source).toBe("ai:consensus");
    expect(out[0].normalizedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(out[0].meta.verdicts).toHaveLength(2);
  });
  it("routes a low-confidence verdict to pending_review", async () => {
    const a = provider("claude", [good], true, 0.95);
    const b = provider("gpt", [], true, 0.5);
    const out = await generateBatch({ cells: [{ interest: "Gaming", difficulty: "easy", count: 1 }], providers: [a, b], isKnownHash: () => false });
    expect(out[0].status).toBe("pending_review");
  });
  it("gen-validate: only pa authors, only pb validates (single verdict), with sourceLabel", async () => {
    // pa would reject if asked, but in gen-validate it never verifies — only pb's
    // verdict gates. pb authors nothing here (its generate is ignored).
    const pa = provider("claude", [good], false, 0.1);
    let pbGenCalled = false, paVerifyCalled = false;
    const pb: QuestionProvider = {
      name: "gpt",
      generate: async () => { pbGenCalled = true; return [malformed]; },
      verify: async () => ({ approve: true, confidence: 0.95, issues: [] }),
    };
    const paSpy: QuestionProvider = { ...pa, verify: async () => { paVerifyCalled = true; return { approve: false, confidence: 0, issues: [] }; } };
    const out = await generateBatch({
      cells: [{ interest: "Gaming", difficulty: "easy", count: 1 }],
      providers: [paSpy, pb], isKnownHash: () => false,
      topology: "gen-validate", sourceLabel: "ai:codex-validated",
    });
    expect(out.length).toBe(1);
    expect(out[0].status).toBe("published");        // gated only by pb's approval
    expect(out[0].source).toBe("ai:codex-validated");
    expect(out[0].meta.generatedBy).toBe("claude"); // pa authored
    expect(out[0].meta.verdicts).toHaveLength(1);    // single validator
    expect(out[0].meta.verdicts[0].by).toBe("gpt");
    expect(pbGenCalled).toBe(false);                 // validator never authors
    expect(paVerifyCalled).toBe(false);              // author never validates
  });
  it("skips a cell whose provider generate throws (resilience) instead of aborting", async () => {
    const throwing: QuestionProvider = { name: "claude", generate: async () => { throw new Error("prompt injection refusal"); }, verify: async () => ({ approve: true, confidence: 0.95, issues: [] }) };
    const b = provider("gpt", [good], true, 0.95);
    const out = await generateBatch({ cells: [{ interest: "Gaming", difficulty: "easy", count: 1 }], providers: [throwing, b], isKnownHash: () => false });
    // claude's generate threw but was caught; gpt's `good` still flows through (both verify ok) → published.
    expect(out.length).toBe(1);
    expect(out[0].status).toBe("published");
  });
});
