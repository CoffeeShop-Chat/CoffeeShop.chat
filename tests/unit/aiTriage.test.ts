import { describe, it, expect } from "vitest";
import { triageDecision } from "../../server/ai/triagePending";

const V = (approve: boolean, confidence: number) => ({ approve, confidence, issues: [] });

describe("triageDecision", () => {
  it("rejects when both verifiers reject (confirmed defect)", () => {
    expect(triageDecision(V(false, 0.9), V(false, 0.8))).toBe("reject");
  });
  it("publishes when both approve with high confidence", () => {
    expect(triageDecision(V(true, 0.95), V(true, 0.85))).toBe("publish");
  });
  it("keeps a split verdict for human review", () => {
    expect(triageDecision(V(true, 0.95), V(false, 0.9))).toBe("keep");
  });
  it("keeps a low-confidence unanimous approval", () => {
    expect(triageDecision(V(true, 0.6), V(true, 0.95))).toBe("keep");
  });
});
