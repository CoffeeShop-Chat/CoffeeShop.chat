import { db } from '../server/db';
import { users } from '../shared/schema';
import { eq, sql } from 'drizzle-orm';
import { generateAvatarFromUser } from '../shared/avatarUtils';

/**
 * Migration script to update all users to use proxy avatar URLs
 * instead of direct DiceBear URLs.
 *
 * This fixes production environments where external API access is blocked.
 */
async function migrateToProxyUrls() {
  console.log('[MIGRATE] Starting migration to proxy avatar URLs...');

  try {
    // Get all users
    const allUsers = await db.select().from(users);
    console.log(`[MIGRATE] Found ${allUsers.length} total users`);

    let updatedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;

    for (const user of allUsers) {
      try {
        // Check if user already has a proxy URL
        if (user.avatarUrl && user.avatarUrl.startsWith('/api/avatars/')) {
          skippedCount++;
          continue;
        }

        // Generate new proxy URL
        const newAvatarUrl = generateAvatarFromUser(user);

        // Update the user
        await db
          .update(users)
          .set({ avatarUrl: newAvatarUrl })
          .where(eq(users.id, user.id));

        updatedCount++;

        // Log first 10 and last 10
        if (updatedCount <= 10 || updatedCount > allUsers.length - skippedCount - errorCount - 10) {
          console.log(`[MIGRATE] Updated ${user.username} (${user.id})`);
          console.log(`  Old: ${user.avatarUrl || 'NULL'}`);
          console.log(`  New: ${newAvatarUrl}`);
        } else if (updatedCount === 11) {
          console.log(`[MIGRATE] ... (migrating ${allUsers.length - skippedCount - 20} more users)`);
        }
      } catch (error) {
        errorCount++;
        console.error(`[MIGRATE] Failed to update user ${user.id}:`, error);
      }
    }

    console.log('\n[MIGRATE] Migration complete!');
    console.log(`[MIGRATE] ✓ Updated: ${updatedCount} users`);
    console.log(`[MIGRATE] - Skipped (already using proxy): ${skippedCount} users`);
    console.log(`[MIGRATE] ✗ Failed: ${errorCount} users`);

    // Verify the results
    const proxyUrlCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(sql`${users.avatarUrl} LIKE '/api/avatars/%'`);

    const totalCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(users);

    console.log(`\n[MIGRATE] Verification:`);
    console.log(`  Total users: ${Number(totalCount[0].count)}`);
    console.log(`  Using proxy URLs: ${Number(proxyUrlCount[0].count)}`);
    console.log(`  Coverage: ${((Number(proxyUrlCount[0].count) / Number(totalCount[0].count)) * 100).toFixed(2)}%`);

    if (errorCount > 0) {
      process.exit(1);
    }

  } catch (error) {
    console.error('[MIGRATE] Fatal error during migration:', error);
    process.exit(1);
  }

  process.exit(0);
}

migrateToProxyUrls();
