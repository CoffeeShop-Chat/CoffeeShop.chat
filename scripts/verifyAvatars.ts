import { db } from '../server/db';
import { users } from '../shared/schema';
import { isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';

async function verifyAvatars() {
  console.log('[AVATAR VERIFY] Checking avatar population status...');

  try {
    // Get total user count
    const totalResult = await db.select({ count: sql<number>`count(*)` }).from(users);
    const totalUsers = Number(totalResult[0].count);

    // Get users with avatarUrl
    const withAvatarResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(sql`${users.avatarUrl} IS NOT NULL`);
    const usersWithAvatar = Number(withAvatarResult[0].count);

    // Get users without avatarUrl
    const withoutAvatarResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(isNull(users.avatarUrl));
    const usersWithoutAvatar = Number(withoutAvatarResult[0].count);

    console.log('[AVATAR VERIFY] Results:');
    console.log(`  Total users: ${totalUsers}`);
    console.log(`  Users with avatarUrl: ${usersWithAvatar}`);
    console.log(`  Users without avatarUrl: ${usersWithoutAvatar}`);
    console.log(`  Coverage: ${((usersWithAvatar / totalUsers) * 100).toFixed(2)}%`);

    // Get a few sample avatar URLs
    const samples = await db
      .select({ id: users.id, username: users.username, avatarUrl: users.avatarUrl })
      .from(users)
      .where(sql`${users.avatarUrl} IS NOT NULL`)
      .limit(5);

    console.log('\n[AVATAR VERIFY] Sample avatar URLs:');
    samples.forEach(user => {
      console.log(`  ${user.username}: ${user.avatarUrl}`);
    });

    if (usersWithoutAvatar === 0) {
      console.log('\n[AVATAR VERIFY] ✓ All users have avatars!');
    } else {
      console.log(`\n[AVATAR VERIFY] ✗ ${usersWithoutAvatar} users still need avatars`);
    }

  } catch (error) {
    console.error('[AVATAR VERIFY] Error:', error);
    process.exit(1);
  }

  process.exit(0);
}

verifyAvatars();
