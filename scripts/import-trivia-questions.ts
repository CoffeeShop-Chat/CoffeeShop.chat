#!/usr/bin/env tsx
import { pool } from '../server/db';
import * as fs from 'fs';
import * as path from 'path';

async function importQuestions() {
  console.log('🔄 Importing trivia questions to database...\n');

  try {
    // Read the export file
    const exportPath = path.join(process.cwd(), 'data', 'trivia-questions-export.json');

    if (!fs.existsSync(exportPath)) {
      console.error('❌ Export file not found at:', exportPath);
      console.error('   Run: npm run export:trivia first');
      process.exit(1);
    }

    const exportData = JSON.parse(fs.readFileSync(exportPath, 'utf-8'));
    const questions = exportData.questions;

    console.log(`📦 Found ${questions.length} questions in export file`);
    console.log(`📅 Exported at: ${exportData.exportedAt}\n`);

    // Check current database state
    const countResult = await pool.query('SELECT COUNT(*) as count FROM trivia_questions');
    const currentCount = parseInt(countResult.rows[0].count);

    console.log(`📊 Current database has ${currentCount} questions\n`);

    // Get all existing question IDs (much faster than checking each one)
    console.log('🔍 Checking for existing questions...');
    const existingResult = await pool.query('SELECT id FROM trivia_questions');
    const existingIds = new Set(existingResult.rows.map(row => row.id));

    // Filter out questions that already exist
    const questionsToImport = questions.filter(q => !existingIds.has(q.id));
    const skipped = questions.length - questionsToImport.length;

    console.log(`   Found ${skipped} existing questions (will skip)`);
    console.log(`   Will import ${questionsToImport.length} new questions\n`);

    if (questionsToImport.length === 0) {
      console.log('✅ All questions already imported! Nothing to do.\n');
      await pool.end();
      process.exit(0);
    }

    // Start transaction
    await pool.query('BEGIN');

    console.log('🔄 Importing questions in batches...\n');
    let imported = 0;
    const batchSize = 100;
    const totalBatches = Math.ceil(questionsToImport.length / batchSize);

    // Import in batches for better performance
    for (let i = 0; i < questionsToImport.length; i += batchSize) {
      const batch = questionsToImport.slice(i, i + batchSize);
      const batchNumber = Math.floor(i / batchSize) + 1;

      try {
        // Build VALUES clause for batch insert
        const values: any[] = [];
        let valueIndex = 1;
        const valueStrings: string[] = [];

        for (const q of batch) {
          valueStrings.push(
            `($${valueIndex}, $${valueIndex + 1}, $${valueIndex + 2}, $${valueIndex + 3}, $${valueIndex + 4}, $${valueIndex + 5}, $${valueIndex + 6}, $${valueIndex + 7})`
          );
          values.push(
            q.id,
            q.interest,
            q.difficulty,
            q.question,
            q.correct_answer,
            JSON.stringify(q.wrong_answers),
            q.is_active,
            q.created_at
          );
          valueIndex += 8;
        }

        // Execute batch insert
        await pool.query(
          `INSERT INTO trivia_questions
           (id, interest, difficulty, question, correct_answer, wrong_answers, is_active, created_at)
           VALUES ${valueStrings.join(', ')}`,
          values
        );

        imported += batch.length;
        console.log(`  ✓ Batch ${batchNumber}/${totalBatches}: Imported ${batch.length} questions (${imported}/${questionsToImport.length} total)`);
      } catch (error: any) {
        console.error(`  ⚠️  Error importing batch ${batchNumber}:`, error.message);
        throw error; // Rollback transaction on error
      }
    }

    // Commit transaction
    await pool.query('COMMIT');

    console.log('\n✅ Import complete!\n');
    console.log('─'.repeat(40));
    console.log(`  Imported: ${imported}`);
    console.log(`  Skipped:  ${skipped} (already existed)`);
    console.log('─'.repeat(40));

    // Verify final count
    const finalCountResult = await pool.query('SELECT COUNT(*) as count FROM trivia_questions');
    const finalCount = parseInt(finalCountResult.rows[0].count);

    console.log(`\n📊 Final database count: ${finalCount} questions\n`);

    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('❌ Import failed:', error);

    try {
      await pool.query('ROLLBACK');
      console.log('⚠️  Transaction rolled back');
    } catch (e) {
      // Ignore rollback errors
    }

    await pool.end();
    process.exit(1);
  }
}

importQuestions();
