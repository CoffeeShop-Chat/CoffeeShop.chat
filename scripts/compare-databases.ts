#!/usr/bin/env tsx
import { storage } from '../server/storage';
import { INTERESTS } from '@shared/schema';
import { pool } from '../server/db';

async function compareDatabases() {
  console.log('\n📊 Trivia Question Database Comparison\n');
  console.log('=' .repeat(80));

  try {
    // Get total count
    const { total } = await storage.getTriviaQuestions({ page: 1, limit: 1 });
    console.log(`\n📈 Total Questions: ${total}\n`);

    // Get detailed breakdown by interest
    console.log('Interest Breakdown:');
    console.log('-'.repeat(80));
    console.log('Interest'.padEnd(15) + 'Total'.padEnd(10) + 'Easy'.padEnd(10) + 'Medium'.padEnd(10) + 'Hard');
    console.log('-'.repeat(80));

    let grandTotal = 0;
    let totalEasy = 0;
    let totalMedium = 0;
    let totalHard = 0;

    for (const interest of INTERESTS) {
      const easy = await storage.getTriviaQuestions({ interest, difficulty: 'easy', page: 1, limit: 1 });
      const medium = await storage.getTriviaQuestions({ interest, difficulty: 'medium', page: 1, limit: 1 });
      const hard = await storage.getTriviaQuestions({ interest, difficulty: 'hard', page: 1, limit: 1 });

      const interestTotal = easy.total + medium.total + hard.total;
      grandTotal += interestTotal;
      totalEasy += easy.total;
      totalMedium += medium.total;
      totalHard += hard.total;

      const status = interestTotal < 10 ? '⚠️' : '✅';
      console.log(
        `${status} ${interest.padEnd(13)}`.padEnd(15) +
        String(interestTotal).padEnd(10) +
        String(easy.total).padEnd(10) +
        String(medium.total).padEnd(10) +
        String(hard.total)
      );
    }

    console.log('-'.repeat(80));
    console.log(
      'TOTAL'.padEnd(15) +
      String(grandTotal).padEnd(10) +
      String(totalEasy).padEnd(10) +
      String(totalMedium).padEnd(10) +
      String(totalHard)
    );
    console.log('='.repeat(80));

    // Check for missing interests
    const emptyInterests = [];
    for (const interest of INTERESTS) {
      const { total } = await storage.getTriviaQuestions({ interest, page: 1, limit: 1 });
      if (total === 0) {
        emptyInterests.push(interest);
      }
    }

    if (emptyInterests.length > 0) {
      console.log(`\n⚠️  WARNING: ${emptyInterests.length} interests have NO questions:`);
      console.log(`   ${emptyInterests.join(', ')}\n`);
    } else {
      console.log('\n✅ All interests have questions!\n');
    }

    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('❌ Error:', error);
    await pool.end();
    process.exit(1);
  }
}

compareDatabases();
