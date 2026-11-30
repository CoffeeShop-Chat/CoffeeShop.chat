import { db } from '../db';
import { userInterests } from '@shared/schema';
import { eq, sql } from 'drizzle-orm';

/**
 * Migrate user interests from "Books" to "Literature"
 * This ensures consistency with the frontend interest naming
 */
export async function migrateUserInterests(): Promise<void> {
  console.log('Starting user interests migration (Books → Literature)...');

  try {
    // Count how many "Books" entries exist before migration
    const beforeCount = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(userInterests)
      .where(eq(userInterests.interest, 'Books'));

    console.log(`Found ${beforeCount[0].count} user interest entries with "Books"`);

    if (beforeCount[0].count === 0) {
      console.log('No "Books" entries found. Migration not needed.');
      return;
    }

    // Update all "Books" entries to "Literature"
    const result = await db
      .update(userInterests)
      .set({ interest: 'Literature' })
      .where(eq(userInterests.interest, 'Books'))
      .returning();

    console.log(`Successfully migrated ${result.length} entries from "Books" to "Literature"`);

    // Verify no "Books" entries remain
    const afterCount = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(userInterests)
      .where(eq(userInterests.interest, 'Books'));

    if (afterCount[0].count === 0) {
      console.log('✓ Migration successful - No "Books" entries remain');
    } else {
      console.warn(`⚠ Warning: ${afterCount[0].count} "Books" entries still exist`);
    }

    // Show distribution of interests after migration
    const distribution = await db
      .select({
        interest: userInterests.interest,
        count: sql<number>`COUNT(*)`
      })
      .from(userInterests)
      .groupBy(userInterests.interest)
      .orderBy(userInterests.interest);

    console.log('\nUser interests distribution after migration:');
    distribution.forEach(row => {
      console.log(`  ${row.interest}: ${row.count}`);
    });

  } catch (error) {
    console.error('Migration failed:', error);
    throw error;
  }
}

// Run if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  migrateUserInterests()
    .then(() => {
      console.log('\n✓ User interests migration completed successfully');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ User interests migration failed:', error);
      process.exit(1);
    });
}
