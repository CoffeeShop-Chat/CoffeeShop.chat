#!/usr/bin/env tsx
// Backfill normalizedHash + source on existing trivia questions, and resolve
// duplicates (keep the oldest per hash) so a UNIQUE(normalizedHash) can be added.
// Deactivated dupes get normalizedHash = NULL (Postgres UNIQUE allows many NULLs)
// and status='rejected'/isActive=false so they're never served.
import { db } from '../server/db';
import { triviaQuestions } from '../shared/schema';
import { hashQuestion } from '../server/triviaDeduplication';
import { eq } from 'drizzle-orm';

async function main() {
  const all = await db.select().from(triviaQuestions).orderBy(triviaQuestions.createdAt);
  console.log(`Backfilling ${all.length} questions...`);

  const keptByHash = new Map<string, string>(); // hash -> oldest kept id
  let updated = 0, deactivatedDupes = 0;

  for (const q of all) {
    const hash = hashQuestion(q.question);
    const source = q.source ?? 'seed-or-import';
    if (keptByHash.has(hash)) {
      // Duplicate of an older row → NULL its hash + deactivate (excluded from serving).
      await db.update(triviaQuestions)
        .set({ normalizedHash: null, source, isActive: false, status: 'rejected' })
        .where(eq(triviaQuestions.id, q.id));
      deactivatedDupes++;
    } else {
      keptByHash.set(hash, q.id);
      await db.update(triviaQuestions)
        .set({ normalizedHash: hash, source })
        .where(eq(triviaQuestions.id, q.id));
      updated++;
    }
  }
  console.log(`Done. ${updated} hashed, ${deactivatedDupes} duplicates deactivated.`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
