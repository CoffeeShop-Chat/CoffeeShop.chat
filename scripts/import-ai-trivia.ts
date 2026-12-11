#!/usr/bin/env tsx
import { readFileSync } from "fs";
import { storage } from "../server/storage";
import { sanitizeText } from "../server/security";
import { loadSimilarityIndex } from "../server/triviaSimilarityPool";

export interface AiBatch { questions: any[]; }

export async function importAiTrivia(batch: AiBatch): Promise<{ inserted: number; submitted: number; rewordedCopies: number }> {
  // Reworded copies of questions already in the database (or earlier in this
  // batch) are not imported: the exact-text hash cannot see them.
  const index = await loadSimilarityIndex();
  let rewordedCopies = 0;
  const kept = batch.questions.filter(q => {
    const candidate = { interest: q.interest, question: q.question, correctAnswer: q.correctAnswer };
    if (index.findCopy(candidate)) { rewordedCopies++; return false; }
    index.add(candidate);
    return true;
  });
  const rows = kept.map(q => ({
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
  return { inserted: created.length, submitted: batch.questions.length, rewordedCopies };
}

if (process.argv[1]?.endsWith("import-ai-trivia.ts")) {
  const path = process.argv[2];
  if (!path) { console.error("usage: npm run import:trivia:ai <batch.json>"); process.exit(1); }
  importAiTrivia(JSON.parse(readFileSync(path, "utf8")))
    .then(r => { console.log(`Imported ${r.inserted}/${r.submitted} (${r.rewordedCopies} reworded copies skipped; the rest were exact duplicates).`); process.exit(0); })
    .catch(e => { console.error(e); process.exit(1); });
}
