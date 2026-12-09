#!/usr/bin/env tsx
/**
 * Reset an admin's second sign-in step — for a lost phone with no backup codes.
 *
 * Clears the admin's authenticator secret and backup codes and signs them out
 * everywhere. At their next sign-in (password) they set it up again. The reset
 * is written to the admin audit log.
 *
 * Usage (needs DATABASE_URL; on the production server, inside the app container):
 *   npx tsx scripts/resetAdminTwoStep.ts --email admin@example.org
 *   docker compose -f docker-compose.prod.yml --env-file .env.production \
 *     exec app npx tsx scripts/resetAdminTwoStep.ts --email admin@example.org
 *
 * Whoever can run this can already read the database, so it adds no new power;
 * it only exists so a locked-out admin does not need hand-written SQL.
 */

import { eq } from 'drizzle-orm';
import { db, pool } from '../server/db';
import { admins, adminActionLogs } from '../shared/schema';
import { resetAdminTwoStep } from '../server/adminTwoStep';

function emailArgument(argv: string[]): string | null {
  const i = argv.indexOf('--email');
  const value = i >= 0 ? argv[i + 1] : undefined;
  return value && !value.startsWith('--') ? value.toLowerCase().trim() : null;
}

async function main() {
  const email = emailArgument(process.argv.slice(2));
  if (!email) {
    console.error('Usage: npx tsx scripts/resetAdminTwoStep.ts --email <admin email>');
    process.exit(1);
  }
  const [admin] = await db.select().from(admins).where(eq(admins.email, email));
  if (!admin) {
    console.error('No admin has that email address. Nothing was changed.');
    process.exit(1);
  }
  await resetAdminTwoStep(admin.id);
  await db.insert(adminActionLogs).values({
    adminId: admin.userId,
    action: 'reset_two_step',
    targetType: 'admin',
    targetId: admin.userId,
    details: { by: 'server command' },
  });
  console.log('Two-step sign-in reset. That admin is signed out everywhere and sets it up again at the next sign-in.');
}

main()
  .catch((error) => {
    console.error('Reset failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
