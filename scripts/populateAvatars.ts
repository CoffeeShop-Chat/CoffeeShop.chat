import { db } from '../server/db';
import { users } from '../shared/schema';
import { isNull, eq } from 'drizzle-orm';
import { generateAvatarFromUser } from '../shared/avatarUtils';

async function populateAvatars() {
  console.log('[AVATAR] Starting avatar population...');

  try {
    // Get all users without avatarUrl
    const usersWithoutAvatars = await db
      .select()
      .from(users)
      .where(isNull(users.avatarUrl));

    console.log(`[AVATAR] Found ${usersWithoutAvatars.length} users without avatarUrl`);

    if (usersWithoutAvatars.length === 0) {
      console.log('[AVATAR] All users already have avatars!');
      return;
    }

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
        console.log(`[AVATAR] Updated user ${user.id} with avatar: ${avatarUrl}`);
      } catch (error) {
        errorCount++;
        console.error(`[AVATAR] Failed to update user ${user.id}:`, error);
      }
    }

    console.log(`[AVATAR] Population complete!`);
    console.log(`[AVATAR] Successfully updated: ${updatedCount} users`);
    console.log(`[AVATAR] Failed: ${errorCount} users`);

    // Verify the results
    const remainingWithoutAvatars = await db
      .select()
      .from(users)
      .where(isNull(users.avatarUrl));

    console.log(`[AVATAR] Users still without avatars: ${remainingWithoutAvatars.length}`);

  } catch (error) {
    console.error('[AVATAR] Fatal error during avatar population:', error);
    process.exit(1);
  }

  process.exit(0);
}

populateAvatars();
