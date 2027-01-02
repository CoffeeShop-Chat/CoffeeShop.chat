import { db } from './db';
import { triviaQuestions } from '@shared/schema';
import { eq, and, sql } from 'drizzle-orm';
import { MIN_PER_CELL } from './triviaConfig';
import { INTERESTS, DIFFICULTIES } from '@shared/schema';
import { lopsidedTopics } from './triviaBalance';

async function showTriviaStats() {
  // Total count
  const total = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published')));

  // By interest
  const byInterest = await db
    .select({
      interest: triviaQuestions.interest,
      count: sql<number>`COUNT(*)`
    })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published')))
    .groupBy(triviaQuestions.interest)
    .orderBy(triviaQuestions.interest);

  // By difficulty
  const byDifficulty = await db
    .select({
      difficulty: triviaQuestions.difficulty,
      count: sql<number>`COUNT(*)`
    })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published')))
    .groupBy(triviaQuestions.difficulty);

  // By interest and difficulty
  const detailed = await db
    .select({
      interest: triviaQuestions.interest,
      difficulty: triviaQuestions.difficulty,
      count: sql<number>`COUNT(*)`
    })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published')))
    .groupBy(triviaQuestions.interest, triviaQuestions.difficulty)
    .orderBy(triviaQuestions.interest, triviaQuestions.difficulty);

  console.log('\n=== TRIVIA QUESTION STATISTICS ===\n');
  console.log(`Total Questions: ${total[0].count}\n`);

  console.log('By Interest:');
  byInterest.forEach(row => {
    console.log(`  ${row.interest.padEnd(15)} ${row.count}`);
  });

  console.log('\nBy Difficulty:');
  byDifficulty.forEach(row => {
    console.log(`  ${row.difficulty.padEnd(10)} ${row.count}`);
  });

  console.log('\nDetailed Breakdown:');
  const grouped: Record<string, Record<string, number>> = {};
  detailed.forEach(row => {
    if (!grouped[row.interest]) grouped[row.interest] = {};
    // COUNT(*) comes back as a string from the pg driver; coerce so the Total
    // column sums numerically instead of concatenating ("211"+"279" → "211279").
    grouped[row.interest][row.difficulty] = Number(row.count);
  });

  console.log('Interest         Easy  Medium  Hard   Total');
  console.log('─'.repeat(50));
  Object.entries(grouped).forEach(([interest, diffs]) => {
    const easy = diffs.easy || 0;
    const medium = diffs.medium || 0;
    const hard = diffs.hard || 0;
    const total = easy + medium + hard;
    console.log(
      `${interest.padEnd(15)} ${String(easy).padStart(5)} ${String(medium).padStart(7)} ${String(hard).padStart(6)} ${String(total).padStart(7)}`
    );
  });

  console.log(`\nCoverage gaps (cells below MIN_PER_CELL=${MIN_PER_CELL}):`);
  let gaps = 0;
  for (const interest of INTERESTS) {
    for (const difficulty of DIFFICULTIES) {
      const n = grouped[interest]?.[difficulty] || 0;
      if (n < MIN_PER_CELL) { console.log(`  ⚠ ${interest} / ${difficulty}: ${n}`); gaps++; }
    }
  }
  console.log(gaps === 0 ? '  ✓ all cells meet the floor' : `  ${gaps} cells below floor`);

  const rows = await db
    .select({ interest: triviaQuestions.interest, question: triviaQuestions.question, correctAnswer: triviaQuestions.correctAnswer })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published')));
  console.log('\nTopics where more than 20% of the questions mention the United States:');
  const lopsided = lopsidedTopics(rows);
  lopsided.forEach(({ interest, share }) => console.log(`  ⚠ ${interest}: ${Math.round(share * 100)}%`));
  if (lopsided.length === 0) console.log('  ✓ none');

  console.log('\n');
  process.exit(0);
}

showTriviaStats();
