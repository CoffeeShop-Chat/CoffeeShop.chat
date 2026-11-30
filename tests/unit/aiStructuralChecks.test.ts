import { describe, it, expect } from "vitest";
import { checkStructure } from "../../server/ai/structuralChecks";
const ok = { interest: "Gaming", difficulty: "easy", question: "Which company created the PlayStation?", correctAnswer: "Sony", wrongAnswers: ["Microsoft","Nintendo","Sega"] };
describe("checkStructure", () => {
  it("accepts a well-formed candidate", () => { expect(checkStructure(ok).valid).toBe(true); });
  it("rejects wrong number of wrong answers", () => { expect(checkStructure({ ...ok, wrongAnswers: ["A","B"] }).valid).toBe(false); });
  it("rejects when correct answer is among the wrongs (case/space-insensitive)", () => { expect(checkStructure({ ...ok, wrongAnswers: [" sony ","B","C"] }).valid).toBe(false); });
  it("rejects duplicate options", () => { expect(checkStructure({ ...ok, wrongAnswers: ["Sega","Sega","Nintendo"] }).valid).toBe(false); });
  it("rejects an invalid interest or difficulty", () => { expect(checkStructure({ ...ok, interest: "Cooking" }).valid).toBe(false); expect(checkStructure({ ...ok, difficulty: "trivial" }).valid).toBe(false); });
  it("rejects too-short question or empty answers", () => { expect(checkStructure({ ...ok, question: "huh?" }).valid).toBe(false); expect(checkStructure({ ...ok, correctAnswer: "" }).valid).toBe(false); });
});
