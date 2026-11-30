import { db } from '../db';
import { triviaQuestions } from '@shared/schema';
import { eq, and, or, ilike, sql, inArray } from 'drizzle-orm';

/**
 * Re-categorize trivia questions to match new category mappings
 */
export async function recategorizeTriviaQuestions(): Promise<void> {
  console.log('Starting trivia questions re-categorization...\n');

  try {
    // Show initial distribution
    console.log('=== BEFORE MIGRATION ===');
    await showDistribution();

    // 1. Books → Literature (rename ALL)
    console.log('\n1. Migrating Books → Literature...');
    const booksResult = await db
      .update(triviaQuestions)
      .set({ interest: 'Literature' })
      .where(eq(triviaQuestions.interest, 'Books'))
      .returning();
    console.log(`   Migrated ${booksResult.length} questions from Books to Literature`);

    // 2. Travel → Science (keyword-based)
    console.log('\n2. Migrating Travel → Science (science keywords)...');
    const scienceKeywords = [
      '%science%', '%nature%', '%animal%', '%species%', '%biology%',
      '%planet%', '%solar%', '%chemical%', '%physics%', '%oxygen%',
      '%atom%', '%DNA%', '%cell%', '%organism%', '%evolution%',
      '%ecosystem%', '%habitat%', '%wildlife%', '%fauna%', '%flora%',
      '%mammal%', '%reptile%', '%amphibian%', '%bird%', '%fish%',
      '%insect%', '%bacteria%', '%virus%', '%protein%', '%enzyme%'
    ];

    const keywordConditions = scienceKeywords.map(keyword =>
      or(
        ilike(triviaQuestions.question, keyword),
        ilike(triviaQuestions.correctAnswer, keyword)
      )
    );

    const scienceCandidates = await db
      .select()
      .from(triviaQuestions)
      .where(
        and(
          eq(triviaQuestions.interest, 'Travel'),
          or(...keywordConditions)
        )
      );

    if (scienceCandidates.length > 0) {
      const scienceIds = scienceCandidates.map(q => q.id);
      const scienceResult = await db
        .update(triviaQuestions)
        .set({ interest: 'Science' })
        .where(inArray(triviaQuestions.id, scienceIds))
        .returning();
      console.log(`   Migrated ${scienceResult.length} questions from Travel to Science`);
      console.log(`   Sample: "${scienceCandidates[0].question.substring(0, 60)}..."`);
    } else {
      console.log('   No Travel questions matched science keywords');
    }

    // 3. Philosophy → Politics (keyword-based)
    console.log('\n3. Migrating Philosophy → Politics (politics keywords)...');
    const politicsKeywords = [
      '%politics%', '%political%', '%government%', '%election%', '%vote%',
      '%president%', '%congress%', '%parliament%', '%democracy%', '%legislation%',
      '%senate%', '%minister%', '%policy%', '%republican%', '%democrat%'
    ];

    const politicsConditions = politicsKeywords.map(keyword =>
      or(
        ilike(triviaQuestions.question, keyword),
        ilike(triviaQuestions.correctAnswer, keyword)
      )
    );

    const politicsCandidates = await db
      .select()
      .from(triviaQuestions)
      .where(
        and(
          eq(triviaQuestions.interest, 'Philosophy'),
          or(...politicsConditions)
        )
      );

    if (politicsCandidates.length > 0) {
      const politicsIds = politicsCandidates.map(q => q.id);
      const politicsResult = await db
        .update(triviaQuestions)
        .set({ interest: 'Politics' })
        .where(inArray(triviaQuestions.id, politicsIds))
        .returning();
      console.log(`   Migrated ${politicsResult.length} questions from Philosophy to Politics`);
      console.log(`   Sample: "${politicsCandidates[0].question.substring(0, 60)}..."`);
    } else {
      console.log('   No Philosophy questions matched politics keywords');
    }

    // 4. Art → Movies (keyword-based)
    console.log('\n4. Migrating Art → Movies (film/TV keywords)...');
    const moviesKeywords = [
      '%film%', '%movie%', '%cinema%', '%director%', '%actor%', '%actress%',
      '%television%', '%TV show%', '%series%', '%Hollywood%', '%Oscar%',
      '%Emmy%', '%screenplay%', '%blockbuster%'
    ];

    const moviesConditions = moviesKeywords.map(keyword =>
      or(
        ilike(triviaQuestions.question, keyword),
        ilike(triviaQuestions.correctAnswer, keyword)
      )
    );

    const moviesCandidates = await db
      .select()
      .from(triviaQuestions)
      .where(
        and(
          eq(triviaQuestions.interest, 'Art'),
          or(...moviesConditions)
        )
      );

    if (moviesCandidates.length > 0) {
      const moviesIds = moviesCandidates.map(q => q.id);
      const moviesResult = await db
        .update(triviaQuestions)
        .set({ interest: 'Movies' })
        .where(inArray(triviaQuestions.id, moviesIds))
        .returning();
      console.log(`   Migrated ${moviesResult.length} questions from Art to Movies`);
      console.log(`   Sample: "${moviesCandidates[0].question.substring(0, 60)}..."`);
    } else {
      console.log('   No Art questions matched movies keywords');
    }

    // 5. Art → Anime (keyword-based)
    console.log('\n5. Migrating Art → Anime (anime/manga keywords)...');
    const animeKeywords = [
      '%anime%', '%manga%', '%Japanese animation%', '%otaku%',
      '%Studio Ghibli%', '%Dragon Ball%', '%Naruto%', '%One Piece%',
      '%Attack on Titan%', '%My Hero Academia%'
    ];

    const animeConditions = animeKeywords.map(keyword =>
      or(
        ilike(triviaQuestions.question, keyword),
        ilike(triviaQuestions.correctAnswer, keyword)
      )
    );

    const animeCandidates = await db
      .select()
      .from(triviaQuestions)
      .where(
        and(
          eq(triviaQuestions.interest, 'Art'),
          or(...animeConditions)
        )
      );

    if (animeCandidates.length > 0) {
      const animeIds = animeCandidates.map(q => q.id);
      const animeResult = await db
        .update(triviaQuestions)
        .set({ interest: 'Anime' })
        .where(inArray(triviaQuestions.id, animeIds))
        .returning();
      console.log(`   Migrated ${animeResult.length} questions from Art to Anime`);
      console.log(`   Sample: "${animeCandidates[0].question.substring(0, 60)}..."`);
    } else {
      console.log('   No Art questions matched anime keywords');
    }

    // Show final distribution
    console.log('\n=== AFTER MIGRATION ===');
    await showDistribution();

    console.log('\n✓ Trivia questions re-categorization complete!');

  } catch (error) {
    console.error('Migration failed:', error);
    throw error;
  }
}

/**
 * Show distribution of questions by interest
 */
async function showDistribution(): Promise<void> {
  const distribution = await db
    .select({
      interest: triviaQuestions.interest,
      count: sql<number>`COUNT(*)`
    })
    .from(triviaQuestions)
    .where(eq(triviaQuestions.isActive, true))
    .groupBy(triviaQuestions.interest)
    .orderBy(triviaQuestions.interest);

  console.log('Question distribution by interest:');
  let total = 0;
  distribution.forEach(row => {
    console.log(`  ${row.interest.padEnd(15)}: ${row.count}`);
    total += Number(row.count);
  });
  console.log(`  ${'TOTAL'.padEnd(15)}: ${total}`);
}

// Run if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  recategorizeTriviaQuestions()
    .then(() => {
      console.log('\n✓ Migration completed successfully');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ Migration failed:', error);
      process.exit(1);
    });
}
