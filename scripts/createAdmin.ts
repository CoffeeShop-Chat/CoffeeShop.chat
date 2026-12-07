#!/usr/bin/env tsx
/**
 * Create Admin Script
 *
 * This script creates an admin account with email and password authentication.
 * Usage: npx tsx scripts/createAdmin.ts --email <email> [--password <password>] [--role <role>] [--no-email]
 *
 * Arguments:
 *   --email <email>      - Admin email address (required)
 *   --password <password> - Admin password (optional, generates secure random password if not provided)
 *   --role <role>        - Admin role: super_admin or moderator (default: super_admin)
 *   --no-email          - Skip sending welcome email (default: send email if SMTP configured)
 *
 * Examples:
 *   npx tsx scripts/createAdmin.ts --email admin@example.com --password MySecurePass123!
 *   npx tsx scripts/createAdmin.ts --email admin@example.com --role moderator
 *   npx tsx scripts/createAdmin.ts --email admin@example.com --no-email
 */

import { db } from '../server/db';
import { admins, users } from '../shared/schema';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { hashPassword, generateSecurePassword, validatePasswordStrength, validateEmail } from '../server/passwordUtils';
import { sendAdminWelcomeEmail, isEmailConfigured } from '../server/emailService';
import { adminPanelPath } from '../server/adminPanelPath';

async function createAdmin() {
  const args = process.argv.slice(2);

  // Parse command line arguments
  let email: string | undefined;
  let password: string | undefined;
  let role = 'super_admin';
  let skipEmail = false;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--email':
        email = args[++i];
        break;
      case '--password':
        password = args[++i];
        break;
      case '--role':
        role = args[++i];
        break;
      case '--no-email':
        skipEmail = true;
        break;
      default:
        console.error(`❌ Unknown argument: ${args[i]}`);
        process.exit(1);
    }
  }

  if (!email) {
    console.error('❌ Error: Email is required');
    console.log('\nUsage: npx tsx scripts/createAdmin.ts --email <email> [--password <password>] [--role <role>] [--no-email]');
    console.log('\nArguments:');
    console.log('  --email <email>       - Admin email address (required)');
    console.log('  --password <password> - Admin password (optional, generates secure random password if not provided)');
    console.log('  --role <role>         - Admin role: super_admin or moderator (default: super_admin)');
    console.log('  --no-email            - Skip sending welcome email');
    console.log('\nExamples:');
    console.log('  npx tsx scripts/createAdmin.ts --email admin@example.com --password MySecurePass123!');
    console.log('  npx tsx scripts/createAdmin.ts --email admin@example.com --role moderator');
    console.log('  npx tsx scripts/createAdmin.ts --email admin@example.com --no-email');
    process.exit(1);
  }

  // Validate email
  if (!validateEmail(email)) {
    console.error('❌ Error: Invalid email format');
    process.exit(1);
  }

  // Validate role
  if (role !== 'super_admin' && role !== 'moderator') {
    console.error('❌ Error: Role must be either "super_admin" or "moderator"');
    process.exit(1);
  }

  try {
    // Check if admin with this email already exists
    const [existingAdmin] = await db.select().from(admins).where(eq(admins.email, email.toLowerCase()));

    if (existingAdmin) {
      console.error(`❌ Error: Admin with email ${email} already exists`);
      process.exit(1);
    }

    // Generate password if not provided
    const finalPassword = password || generateSecurePassword(16);

    // Validate password strength
    const validation = validatePasswordStrength(finalPassword);
    if (!validation.isValid) {
      console.error('❌ Error: Password does not meet requirements:');
      validation.errors.forEach(error => console.error(`  - ${error}`));
      process.exit(1);
    }

    // Hash password
    const passwordHash = await hashPassword(finalPassword);

    // Create a dummy user for the admin (admins don't need regular user accounts but schema requires it)
    const [user] = await db
      .insert(users)
      .values({
        id: randomUUID(),
        username: `admin_${Date.now()}`,
        email: email.toLowerCase(),
        createdAt: new Date(),
      })
      .returning();

    // Create admin
    const [newAdmin] = await db
      .insert(admins)
      .values({
        id: randomUUID(),
        userId: user.id,
        email: email.toLowerCase(),
        passwordHash,
        role: role as 'super_admin' | 'moderator',
        mustChangePassword: !password, // Force change password if auto-generated
        failedLoginAttempts: 0,
        createdAt: new Date(),
        createdBy: null, // First admin has no creator
      })
      .returning();

    console.log('✅ Admin account created successfully!');
    console.log('\n📋 Admin Details:');
    console.log(`   Email: ${newAdmin.email}`);
    console.log(`   Role: ${newAdmin.role}`);
    console.log(`   Created: ${newAdmin.createdAt?.toISOString()}`);

    if (!password) {
      console.log(`   Temporary password: ${finalPassword}`);
      console.log('   ⚠️  IMPORTANT: Save this password securely! It will not be shown again.');
      console.log('   ⚠️  You will be required to change this password on first login.');
    }

    // Send welcome email if configured and not skipped
    if (!skipEmail && isEmailConfigured()) {
      console.log('\n📧 Sending welcome email...');
      const emailSent = await sendAdminWelcomeEmail(newAdmin.email, newAdmin.email, finalPassword);
      if (emailSent) {
        console.log('✅ Welcome email sent successfully');
      } else {
        console.log('⚠️  Failed to send welcome email. Please share the credentials manually.');
      }
    } else if (!isEmailConfigured()) {
      console.log('\n⚠️  Email service not configured. Skipping welcome email.');
      console.log('   Configure SMTP environment variables to enable email functionality.');
    }

    console.log('\n🎉 Admin account is ready!');
    console.log(`   Login at: ${adminPanelPath()}/login`);
    console.log(`   Email: ${newAdmin.email}`);

    process.exit(0);
  } catch (error) {
    console.error('❌ Error creating admin:', error);
    console.error('\nPlease check that:');
    console.error('  1. DATABASE_URL is set correctly in your environment');
    console.error('  2. The database migrations have been run');
    console.error('  3. The email is not already in use');
    process.exit(1);
  }
}

createAdmin();
