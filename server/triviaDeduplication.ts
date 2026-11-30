import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { triviaQuestions } from '@shared/schema';

/**
 * Normalizes question text for duplicate detection
 * Removes punctuation, case differences, and extra whitespace
 */
export function normalizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[?.!,;:'"]/g, '');
}

/**
 * Checks if a question already exists in the database
 * Uses the stored normalized hash to catch duplicates with slight variations
 */
export async function isDuplicate(question: string): Promise<boolean> {
  const [row] = await db
    .select({ id: triviaQuestions.id })
    .from(triviaQuestions)
    .where(eq(triviaQuestions.normalizedHash, hashQuestion(question)))
    .limit(1);
  return !!row;
}

/** Stable SHA-256 of the normalized question text — used for DB-level dedup. */
export function hashQuestion(text: string): string {
  return createHash('sha256').update(normalizeQuestion(text)).digest('hex');
}
