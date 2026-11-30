#!/usr/bin/env tsx
import { pool } from '../server/db';
import * as fs from 'fs';
import * as path from 'path';

async function exportQuestions() {
  console.log('🔄 Exporting trivia questions from development database...\n');

  try {
    // Query all active trivia questions
    const result = await pool.query(`
      SELECT
        id,
        interest,
        difficulty,
        question,
        correct_answer,
        wrong_answers,
        is_active,
        created_at
      FROM trivia_questions
      WHERE is_active = true
      ORDER BY interest, difficulty, created_at
    `);

    const questions = result.rows;
    console.log(`✅ Found ${questions.length} questions to export\n`);

    // Create data directory if it doesn't exist
    const dataDir = path.join(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    // Write to JSON file
    const exportPath = path.join(dataDir, 'trivia-questions-export.json');
    fs.writeFileSync(
      exportPath,
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          totalQuestions: questions.length,
          questions: questions
        },
        null,
        2
      )
    );

    console.log(`✅ Exported to: ${exportPath}`);
    console.log(`📊 File size: ${(fs.statSync(exportPath).size / 1024 / 1024).toFixed(2)} MB\n`);

    // Show breakdown by interest
    const breakdown: Record<string, number> = {};
    questions.forEach(q => {
      breakdown[q.interest] = (breakdown[q.interest] || 0) + 1;
    });

    console.log('📈 Breakdown by interest:');
    console.log('─'.repeat(40));
    Object.entries(breakdown)
      .sort((a, b) => b[1] - a[1])
      .forEach(([interest, count]) => {
        console.log(`  ${interest.padEnd(20)} ${count}`);
      });
    console.log('─'.repeat(40));
    console.log(`  ${'TOTAL'.padEnd(20)} ${questions.length}\n`);

    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('❌ Export failed:', error);
    await pool.end();
    process.exit(1);
  }
}

exportQuestions();
