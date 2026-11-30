import { INTERESTS, DIFFICULTIES } from "@shared/schema";

export interface CandidateShape {
  interest: string; difficulty: string; question: string;
  correctAnswer: string; wrongAnswers: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

export function checkStructure(c: any): { valid: boolean; reason?: string } {
  if (!c || typeof c !== "object") return { valid: false, reason: "not an object" };
  if (!(INTERESTS as readonly string[]).includes(c.interest)) return { valid: false, reason: "invalid interest" };
  if (!(DIFFICULTIES as readonly string[]).includes(c.difficulty)) return { valid: false, reason: "invalid difficulty" };
  if (typeof c.question !== "string" || c.question.trim().length < 10 || c.question.length > 500) return { valid: false, reason: "question length" };
  if (typeof c.correctAnswer !== "string" || c.correctAnswer.trim().length < 1 || c.correctAnswer.length > 200) return { valid: false, reason: "correct length" };
  if (!Array.isArray(c.wrongAnswers) || c.wrongAnswers.length !== 3) return { valid: false, reason: "need exactly 3 wrong" };
  if (!c.wrongAnswers.every((w: any) => typeof w === "string" && w.trim().length >= 1 && w.length <= 200)) return { valid: false, reason: "wrong length" };
  const all = [c.correctAnswer, ...c.wrongAnswers].map(norm);
  if (new Set(all).size !== all.length) return { valid: false, reason: "duplicate/overlapping options" };
  return { valid: true };
}
