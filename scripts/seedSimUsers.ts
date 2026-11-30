// Local QA/sim helper: 10 mock users in Dhaka — 5 registered (email+password),
// 5 unregistered (anonymous). Fresh 2h sessions. Idempotent (wipes sim_* first).
// Refuses to run in production. Prints ids + session tokens as JSON.
//   npx tsx --env-file=.env scripts/seedSimUsers.ts
import { db } from '../server/db';
import {
  users, userCredentials, anonymousSessions, csrfTokens, userInterests,
  friendships, messages, duels, duelParticipants, duelAnswers, userRatings, ignoredUsers,
} from '../shared/schema';
import { hashPassword } from '../server/passwordUtils';
import { randomUUID } from 'crypto';
import { eq, or, like } from 'drizzle-orm';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed sim users in production.'); process.exit(1);
}

const DHAKA = { lat: 23.8103, lng: 90.4125 };
const PASSWORD = 'Testpass123!';
const AGES = ['18-24', '25-34', '35-44'];
const GENDERS = ['male', 'female', 'non-binary'];
// Overlapping interests so they match + share trivia categories for duels.
// MUST be canonical INTERESTS values (capitalized) — the duel category filter
// matches trivia_questions.interest exactly, so lowercase/non-canonical values
// (e.g. 'coffee', which isn't even a valid interest) yield empty question pools.
const INTEREST_POOL = ['Technology', 'Music', 'Movies', 'Science', 'Gaming', 'Art', 'Sports', 'Food'];

const specs = [
  ...Array.from({ length: 5 }, (_, i) => ({ username: `sim_reg${i + 1}`, registered: true })),
  ...Array.from({ length: 5 }, (_, i) => ({ username: `sim_anon${i + 1}`, registered: false })),
];

async function purge(userId: string) {
  await db.delete(duelAnswers).where(eq(duelAnswers.userId, userId));
  await db.delete(duelParticipants).where(eq(duelParticipants.userId, userId));
  await db.delete(duels).where(or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)));
  await db.delete(userRatings).where(or(eq(userRatings.raterId, userId), eq(userRatings.ratedUserId, userId), eq(userRatings.conversationPartnerId, userId)));
  await db.delete(ignoredUsers).where(or(eq(ignoredUsers.userId, userId), eq(ignoredUsers.ignoredUserId, userId)));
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
  // Wipe any prior sim_* users (children first).
  for (const e of await db.select({ id: users.id }).from(users).where(like(users.username, 'sim\\_%'))) await purge(e.id);

  const out: Array<Record<string, unknown>> = [];
  specs.forEach; // (keep tsc happy about unused import shapes)
  let idx = 0;
  for (const s of specs) {
    const interests = [INTEREST_POOL[idx % INTEREST_POOL.length], INTEREST_POOL[(idx + 3) % INTEREST_POOL.length]];
    const [u] = await db.insert(users).values({
      id: randomUUID(),
      username: s.username,
      isRegistered: s.registered,
      ageAttestedAt: new Date(),
      ageRange: AGES[idx % AGES.length],
      gender: GENDERS[idx % GENDERS.length],
      latitude: DHAKA.lat, longitude: DHAKA.lng, country: 'Bangladesh', city: 'Dhaka',
      createdAt: new Date(), lastActive: new Date(),
    }).returning();

    if (s.registered) {
      await db.insert(userCredentials).values({ userId: u.id, email: `${s.username}@test.local`, passwordHash: pw, emailVerified: true });
    }
    for (const interest of interests) await db.insert(userInterests).values({ userId: u.id, interest });

    const token = randomUUID();
    await db.insert(anonymousSessions).values({ userId: u.id, sessionToken: token, expiresAt: new Date(Date.now() + 2 * 3600 * 1000) });
    out.push({ username: s.username, id: u.id, registered: s.registered, email: s.registered ? `${s.username}@test.local` : null, interests, token });
    idx++;
  }

  console.log(JSON.stringify({ password: PASSWORD, users: out }, null, 2));
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
