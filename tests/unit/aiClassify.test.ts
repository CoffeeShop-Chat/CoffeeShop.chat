import { describe, it, expect } from "vitest";
import { classify, type Verdict } from "../../server/ai/classify";
const v = (approve: boolean, confidence: number): Verdict => ({ approve, confidence, issues: [] });
describe("classify", () => {
  it("both approve high-confidence → published/ai:consensus", () => { expect(classify(v(true,0.95), v(true,0.9))).toEqual({ status: "published", source: "ai:consensus" }); });
  it("both approve but one low-confidence → pending_review", () => { expect(classify(v(true,0.95), v(true,0.6))).toEqual({ status: "pending_review", source: "ai:consensus" }); });
  it("disagree → pending_review", () => { expect(classify(v(true,0.95), v(false,0.9))).toEqual({ status: "pending_review", source: "ai:consensus" }); });
  it("both reject → drop", () => { expect(classify(v(false,0.9), v(false,0.8))).toEqual({ drop: true }); });
});
