import { db } from '../server/db';
import { users } from '../shared/schema';
import { isNull, eq } from 'drizzle-orm';
import { generateAvatarFromUser } from '../shared/avatarUtils';

/**
 * Deployment safeguard script to ensure all users have avatars.
 * This script can be added to CI/CD pipelines to automatically
 * populate avatars for any users that are missing them.
 *
 * Usage: npx tsx scripts/ensureAvatarsPopulated.ts
 */
async function ensureAvatarsPopulated() {
  console.log('[ENSURE AVATARS] Starting avatar population check...');

  try {
    // Get all users without avatarUrl
    const usersWithoutAvatars = await db
      .select()
      .from(users)
      .where(isNull(users.avatarUrl));

    if (usersWithoutAvatars.length === 0) {
      console.log('[ENSURE AVATARS] ✓ All users already have avatars. No action needed.');
      return;
    }

    console.log(`[ENSURE AVATARS] Found ${usersWithoutAvatars.length} users without avatarUrl. Populating...`);

    let updatedCount = 0;
    let errorCount = 0;

    for (const user of usersWithoutAvatars) {
      try {
        // Generate avatar URL for this user
        const avatarUrl = generateAvatarFromUser(user);

        // Update the user with the new avatarUrl
        await db
          .update(users)
          .set({ avatarUrl })
          .where(eq(users.id, user.id));

        updatedCount++;

        // Only log first 10 and last 10 to avoid flooding logs
        if (updatedCount <= 10 || updatedCount > usersWithoutAvatars.length - 10) {
          console.log(`[ENSURE AVATARS] Updated user ${user.username} (${user.id})`);
        } else if (updatedCount === 11) {
          console.log(`[ENSURE AVATARS] ... (${usersWithoutAvatars.length - 20} more updates in progress)`);
        }
      } catch (error) {
        errorCount++;
        console.error(`[ENSURE AVATARS] Failed to update user ${user.id}:`, error);
      }
    }

    console.log('\n[ENSURE AVATARS] Population complete!');
    console.log(`[ENSURE AVATARS] ✓ Successfully updated: ${updatedCount} users`);

    if (errorCount > 0) {
      console.log(`[ENSURE AVATARS] ✗ Failed: ${errorCount} users`);
      process.exit(1); // Exit with error code for CI/CD
    }

    // Verify the results
    const remainingWithoutAvatars = await db
      .select()
      .from(users)
      .where(isNull(users.avatarUrl));

    if (remainingWithoutAvatars.length === 0) {
      console.log('[ENSURE AVATARS] ✓ Verification passed: All users have avatars');
    } else {
      console.log(`[ENSURE AVATARS] ✗ Warning: ${remainingWithoutAvatars.length} users still without avatars`);
      process.exit(1); // Exit with error code for CI/CD
    }

  } catch (error) {
    console.error('[ENSURE AVATARS] Fatal error during avatar population:', error);
    process.exit(1);
  }

  process.exit(0);
}

ensureAvatarsPopulated();
