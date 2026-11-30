#!/usr/bin/env tsx
import { storage } from '../server/storage';
import { seedTriviaQuestions } from '../server/seedTriviaQuestions';
import { pool } from '../server/db';

async function ensureQuestions() {
  console.log('🔍 Checking trivia question coverage...');

  try {
    const { total } = await storage.getTriviaQuestions({ page: 1, limit: 1 });

    if (total === 0) {
      console.log('📝 No questions found. Seeding database...');
      await seedTriviaQuestions();
      console.log('✅ Seeding complete!');

      // Verify seeding worked
      const { total: newTotal } = await storage.getTriviaQuestions({ page: 1, limit: 1 });
      console.log(`✅ Database now has ${newTotal} questions`);
    } else {
      console.log(`✅ Found ${total} questions. No seeding needed.`);
    }

    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to ensure trivia questions:', error);
    await pool.end();
    process.exit(1);
  }
}

ensureQuestions();
