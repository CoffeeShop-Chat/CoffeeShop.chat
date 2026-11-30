#!/usr/bin/env tsx
import { readFileSync } from "fs";
import { storage } from "../server/storage";
import { sanitizeText } from "../server/security";

export interface AiBatch { questions: any[]; }

export async function importAiTrivia(batch: AiBatch): Promise<{ inserted: number; submitted: number }> {
  const rows = batch.questions.map(q => ({
    interest: q.interest, difficulty: q.difficulty,
    question: sanitizeText(q.question, 500),
    correctAnswer: sanitizeText(q.correctAnswer, 200),
    wrongAnswers: (q.wrongAnswers as string[]).map(w => sanitizeText(w, 200)),
    isActive: true,
    source: q.source ?? "ai:consensus",
    // Honor all three statuses faithfully (a hand-reviewed batch may mark a row
    // 'rejected' to keep-but-not-serve it); unknown values default to published.
    status: q.status === "pending_review" || q.status === "rejected" ? q.status : "published",
    tags: Array.isArray(q.tags) ? q.tags : [],
    meta: q.meta ?? null,
  }));
  const created = await storage.bulkCreateTriviaQuestions(rows as any);
  return { inserted: created.length, submitted: rows.length };
}

if (process.argv[1]?.endsWith("import-ai-trivia.ts")) {
  const path = process.argv[2];
  if (!path) { console.error("usage: npm run import:trivia:ai <batch.json>"); process.exit(1); }
  importAiTrivia(JSON.parse(readFileSync(path, "utf8")))
    .then(r => { console.log(`Imported ${r.inserted}/${r.submitted} (rest were duplicates).`); process.exit(0); })
    .catch(e => { console.error(e); process.exit(1); });
}
