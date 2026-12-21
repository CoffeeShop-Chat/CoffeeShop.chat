import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { triviaQuestions } from "@shared/schema";
import { createSimilarityIndex, type SimilarityIndex } from "./triviaSimilarity";
import { hasHtmlEntity } from "./triviaText";

/**
 * A reworded-copy index over the questions that are live or waiting for review
 * (rejected ones do not count: a copy of a removed question may be wanted).
 * Load it once per import or generation run, then check each candidate.
 */
export async function loadSimilarityIndex(): Promise<SimilarityIndex> {
  const rows = await db
    .select({ interest: triviaQuestions.interest, question: triviaQuestions.question, correctAnswer: triviaQuestions.correctAnswer })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), inArray(triviaQuestions.status, ["published", "pending_review"])));
  return createSimilarityIndex(rows);
}

/**
 * For importers: returns a check that is false when a question must not be
 * imported — text still holding an HTML code after decoding, or a reworded copy
 * of a question already in the pool or accepted earlier in this run. The index
 * is loaded on first use.
 */
export function createImportGuard() {
  let index: SimilarityIndex | null = null;
  return async function acceptable(interest: string, question: string, correctAnswer: string, wrongAnswers: string[]): Promise<boolean> {
    if (interest === "Travel" && /\bGreek\s+alphabet\b/i.test(question)) return false;
    if ([question, correctAnswer, ...wrongAnswers].some(hasHtmlEntity)) return false;
    index ??= await loadSimilarityIndex();
    const candidate = { interest, question, correctAnswer };
    if (index.findCopy(candidate)) return false;
    index.add(candidate);
    return true;
  };
}
