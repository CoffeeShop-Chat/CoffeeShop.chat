#!/usr/bin/env tsx
/**
 * Reset an existing admin's password to a known value (local/dev convenience).
 *
 * Usage: npx tsx scripts/resetAdminPassword.ts --email <email> --password <password>
 *
 * Updates the admins row in place: sets password_hash (via the same
 * passwordUtils.hashPassword used by createAdmin.ts), clears
 * must_change_password, and unlocks the account (failed attempts + lockout).
 * Refuses to run against a production database.
 */
import { db } from '../server/db';
import { admins } from '../shared/schema';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../server/passwordUtils';

function getArg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to reset admin passwords in production (NODE_ENV=production).');
    process.exit(1);
  }

  const email = getArg('--email');
  const password = getArg('--password');
  if (!email || !password) {
    console.error('Usage: npx tsx scripts/resetAdminPassword.ts --email <email> --password <password>');
    process.exit(1);
  }

  const [existing] = await db.select().from(admins).where(eq(admins.email, email));
  if (!existing) {
    console.error(`No admin found with email ${email}`);
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  await db.update(admins)
    .set({
      passwordHash,
      mustChangePassword: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
    })
    .where(eq(admins.email, email));

  console.log(`✓ Reset password for ${email} (role: ${existing.role})`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
