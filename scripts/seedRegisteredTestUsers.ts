// Local QA helper: create a few REGISTERED users in Dhaka so registered-only
// flows (friends, etc.) can be exercised end-to-end. Idempotent — re-running
// wipes the prior qa_* users first. Refuses to run in production.
//   npx tsx --env-file=.env scripts/seedRegisteredTestUsers.ts
import { db } from '../server/db';
import {
  users, userCredentials, anonymousSessions, csrfTokens, userInterests,
  friendships, messages,
} from '../shared/schema';
import { hashPassword } from '../server/passwordUtils';
import { randomUUID } from 'crypto';
import { eq, or } from 'drizzle-orm';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed test users in production.');
  process.exit(1);
}

const DHAKA = { lat: 23.8103, lng: 90.4125 };
const PASSWORD = 'Testpass123!';
const specs = [
  { username: 'qa_alice', email: 'qa_alice@test.local', interests: ['coffee', 'technology'] },
  { username: 'qa_bob', email: 'qa_bob@test.local', interests: ['coffee', 'music'] },
  { username: 'qa_carol', email: 'qa_carol@test.local', interests: ['coffee', 'art'] },
];

async function purge(userId: string) {
  await db.delete(messages).where(or(eq(messages.senderId, userId), eq(messages.receiverId, userId)));
  await db.delete(friendships).where(or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId)));
  await db.delete(anonymousSessions).where(eq(anonymousSessions.userId, userId));
  await db.delete(csrfTokens).where(eq(csrfTokens.userId, userId));
  await db.delete(userInterests).where(eq(userInterests.userId, userId));
  await db.delete(userCredentials).where(eq(userCredentials.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

async function main() {
  const pw = await hashPassword(PASSWORD);
  const out: Array<{ username: string; id: string; email: string; token: string }> = [];

  for (const s of specs) {
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.username, s.username));
    for (const e of existing) await purge(e.id);

    const [u] = await db.insert(users).values({
      id: randomUUID(),
      username: s.username,
      isRegistered: true,
      ageAttestedAt: new Date(),
      latitude: DHAKA.lat,
      longitude: DHAKA.lng,
      country: 'Bangladesh',
      city: 'Dhaka',
      createdAt: new Date(),
      lastActive: new Date(),
    }).returning();

    await db.insert(userCredentials).values({
      userId: u.id, email: s.email, passwordHash: pw, emailVerified: true,
    });
    for (const interest of s.interests) {
      await db.insert(userInterests).values({ userId: u.id, interest });
    }
    const token = randomUUID();
    await db.insert(anonymousSessions).values({
      userId: u.id, sessionToken: token, expiresAt: new Date(Date.now() + 2 * 3600 * 1000),
    });
    out.push({ username: s.username, id: u.id, email: s.email, token });
  }

  console.log(JSON.stringify({ password: PASSWORD, users: out }, null, 2));
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
