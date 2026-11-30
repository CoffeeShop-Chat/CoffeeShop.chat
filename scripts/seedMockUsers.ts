#!/usr/bin/env tsx
/**
 * Seed mock users (+ posts, comments, a DM thread) for local testing.
 * Bypasses the API rate limiter by writing through the DB layer directly.
 * Run: DATABASE_URL=... npx tsx scripts/seedMockUsers.ts
 */
import { db } from '../server/db';
import { users, userInterests, posts, postComments, messages, anonymousSessions } from '../shared/schema';
import { randomUUID } from 'crypto';

// Split the demo crowd across two Bangladeshi cities so a viewer in either
// gets a populated local feed. Posts inherit the author's coordinates.
const CITY: Record<string, { lat: number; lng: number }> = {
  Dhaka: { lat: 23.8103, lng: 90.4125 },
  Chattogram: { lat: 22.3569, lng: 91.7832 },
};
const cityFor = (i: number) => (i < 15 ? 'Dhaka' : 'Chattogram'); // first 15 → Dhaka, rest → Chattogram
const jitter = () => (Math.random() - 0.5) * 0.1; // ~±0.05° ≈ within ~5 km (stays in-city)

const MOCK = [
  { username: 'QuietPenguin', ageRange: '25-34', gender: 'Non-binary', bio: 'Quiet talkers, sharp opinions on espresso.', interests: ['Music', 'Philosophy', 'Photography'] },
  { username: 'MossyOwl',      ageRange: '35-44', gender: 'Female',     bio: 'Roastery hunter. Names beans after poets.',     interests: ['Food', 'Photography', 'Literature'] },
  { username: 'VelvetFox',     ageRange: '25-34', gender: 'Male',       bio: 'Indie cinema after dark.',                      interests: ['Movies', 'Art', 'Music'] },
  { username: 'NorthernGale',  ageRange: '18-24', gender: 'Female',     bio: 'Snow today, museum tomorrow.',                  interests: ['Travel', 'Art', 'Photography'] },
  { username: 'LindenWalk',    ageRange: '45-54', gender: 'Male',       bio: 'Long reads, slow coffee.',                      interests: ['Literature', 'Philosophy', 'Science'] },
  { username: 'EmberKite',     ageRange: '25-34', gender: 'Female',     bio: 'Builds things, breaks things.',                 interests: ['Technology', 'Gaming', 'Music'] },
  { username: 'CedarThrush',   ageRange: '35-44', gender: 'Male',       bio: 'Trail runs and flat whites.',                   interests: ['Fitness', 'Travel', 'Food'] },
  { username: 'AmberLane',     ageRange: '18-24', gender: 'Non-binary', bio: 'Anime, espresso, repeat.',                      interests: ['Anime', 'Gaming', 'Art'] },
  { username: 'SableMartin',   ageRange: '25-34', gender: 'Female',     bio: 'Synths, sci-fi, and single-origin.',            interests: ['Music', 'Science', 'Technology'] },
  { username: 'RowanField',    ageRange: '35-44', gender: 'Male',       bio: 'Maps, mountains, and mochas.',                  interests: ['Travel', 'Photography', 'Fitness'] },
  { username: 'IndigoVale',    ageRange: '25-34', gender: 'Non-binary', bio: 'Paints by day, argues by night.',               interests: ['Art', 'Philosophy', 'Literature'] },
  { username: 'BasilCourt',    ageRange: '45-54', gender: 'Male',       bio: 'Chess, jazz, and a quiet corner.',              interests: ['Music', 'Science', 'Literature'] },
  { username: 'WrenHollow',    ageRange: '18-24', gender: 'Female',     bio: 'Plant mom, code intern.',                       interests: ['Technology', 'Food', 'Gaming'] },
  { username: 'TealMarsh',     ageRange: '25-34', gender: 'Female',     bio: 'Documentaries and dark roast.',                 interests: ['Movies', 'Politics', 'Travel'] },
  { username: 'OnyxBarrow',    ageRange: '35-44', gender: 'Male',       bio: 'Lifts heavy, reads heavier.',                   interests: ['Fitness', 'Philosophy', 'Sports'] },
  { username: 'PoppyWilde',    ageRange: '18-24', gender: 'Female',     bio: 'Festival hopper, latte artist.',                interests: ['Music', 'Art', 'Photography'] },
  { username: 'FernGladstone', ageRange: '25-34', gender: 'Female',     bio: 'Botany nerd with a cold brew habit.',           interests: ['Science', 'Food', 'Photography'] },
  { username: 'AsterClyde',    ageRange: '35-44', gender: 'Male',       bio: 'Vinyl crates and corner booths.',               interests: ['Music', 'Movies', 'Art'] },
  { username: 'MarloQuinn',    ageRange: '18-24', gender: 'Non-binary', bio: 'Speedruns by night, sketches by day.',          interests: ['Gaming', 'Art', 'Technology'] },
  { username: 'HazelByrne',    ageRange: '45-54', gender: 'Female',     bio: 'Cryptic crosswords, strong tea.',               interests: ['Literature', 'Science', 'Philosophy'] },
  { username: 'DorianAsh',     ageRange: '25-34', gender: 'Male',       bio: 'Street food cartographer.',                     interests: ['Food', 'Travel', 'Photography'] },
  { username: 'JunoPrice',     ageRange: '35-44', gender: 'Female',     bio: 'Marathoner who reads on the train.',            interests: ['Fitness', 'Literature', 'Travel'] },
  { username: 'KestrelFinn',   ageRange: '18-24', gender: 'Male',       bio: 'Bird photos and basslines.',                    interests: ['Photography', 'Music', 'Science'] },
  { username: 'SaffronReed',   ageRange: '25-34', gender: 'Female',     bio: 'Spice merchant of the group chat.',             interests: ['Food', 'Art', 'Travel'] },
  { username: 'TheoVance',     ageRange: '45-54', gender: 'Male',       bio: 'Old maps, new arguments.',                      interests: ['Politics', 'Literature', 'Philosophy'] },
  { username: 'NovaHartley',   ageRange: '25-34', gender: 'Non-binary', bio: 'Astrophotography and ambient sets.',            interests: ['Science', 'Music', 'Photography'] },
  { username: 'BriarMoss',     ageRange: '18-24', gender: 'Female',     bio: 'Tabletop campaigns, oat lattes.',               interests: ['Gaming', 'Anime', 'Art'] },
  { username: 'CallowayDean',  ageRange: '35-44', gender: 'Male',       bio: 'Documentary binge, slow espresso.',             interests: ['Movies', 'Politics', 'Food'] },
  { username: 'IslaPemberton', ageRange: '25-34', gender: 'Female',     bio: 'Climbs walls, writes poems.',                   interests: ['Fitness', 'Literature', 'Travel'] },
  { username: 'RuneOakley',    ageRange: '35-44', gender: 'Male',       bio: 'Woodworker who quotes Stoics.',                 interests: ['Philosophy', 'Art', 'Food'] },
];

const POSTS = [
  'Working from the corner cafe — anyone want to argue about analog cameras over a flat white?',
  'Found a roastery that names every bean after a poet. Currently sipping a Borges.',
  'Indie cinema tonight, 50km radius. Tell me your favourite quiet film.',
  'Snow today, museum tomorrow. Looking for someone to share warm drinks and slow conversations.',
  'Late-night ToS reading. anyone else find clauses 4 and 7 a little spicy?',
  'Just shipped a side project. Reward = the biggest oat latte downtown.',
];

async function main() {
  // Refuse to run against a production database — this injects fake users,
  // posts, and DMs that would pollute real data.
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to seed mock users in production (NODE_ENV=production).');
    process.exit(1);
  }

  console.log('Seeding mock users…');
  const created: { id: string; username: string; city: string; lat: number; lng: number }[] = [];

  const { eq, and, gt, sql } = await import('drizzle-orm');
  for (let idx = 0; idx < MOCK.length; idx++) {
    const m = MOCK[idx];
    const city = cityFor(idx);
    const base = CITY[city];
    let lat = base.lat + jitter();
    let lng = base.lng + jitter();
    // Get-or-create the user (idempotent: re-running won't duplicate).
    const existing = await db.select().from(users).where(eq(users.username, m.username));
    let id: string;
    if (existing.length) {
      id = existing[0].id;
      // Relocate users seeded before the Bangladesh move (or in the wrong city).
      if (existing[0].country !== 'Bangladesh' || existing[0].city !== city) {
        await db.update(users).set({ latitude: lat, longitude: lng, country: 'Bangladesh', city }).where(eq(users.id, id));
        console.log(`  ↻ ${m.username} → ${city}`);
      } else {
        lat = existing[0].latitude as number;
        lng = existing[0].longitude as number;
        console.log(`  · ${m.username} exists (${city})`);
      }
    } else {
      id = randomUUID();
      await db.insert(users).values({
        id,
        username: m.username,
        ageRange: m.ageRange,
        gender: m.gender,
        bio: m.bio,
        latitude: lat,
        longitude: lng,
        country: 'Bangladesh',
        city,
        isRegistered: false,
        lastActive: new Date(),           // makes them "active now"
        createdAt: new Date(),
        averageRating: 4 + Math.floor(Math.random() * 2),
        ratingCount: 1 + Math.floor(Math.random() * 20),
      });
      await db.insert(userInterests).values(m.interests.map((interest) => ({ id: randomUUID(), userId: id, interest })));
      console.log(`  ✓ ${m.username}  (${city}; ${m.interests.join(', ')})`);
    }
    // Ensure a valid "logged-in" session exists. expiresAt is required + enforced
    // by storage.getUserBySessionToken (gt(expiresAt, now)); an older seed run
    // omitted it (insert failed silently), so back-fill any user missing one.
    const live = await db.select().from(anonymousSessions)
      .where(and(eq(anonymousSessions.userId, id), gt(anonymousSessions.expiresAt, new Date())));
    if (!live.length) {
      await db.insert(anonymousSessions).values({
        id: randomUUID(),
        userId: id,
        sessionToken: 'seed-' + randomUUID(),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
        createdAt: new Date(),
      });
      console.log(`    ↳ session issued`);
    }
    created.push({ id, username: m.username, city, lat, lng });
  }

  // Split the 6 posts across both cities (first 3 → Dhaka, last 3 → Chattogram)
  // so a viewer in either city sees a populated local feed.
  const dhaka = created.filter((c) => c.city === 'Dhaka');
  const ctg = created.filter((c) => c.city === 'Chattogram');
  const postAuthor = (i: number) => (i < 3 ? dhaka[i % dhaka.length] : ctg[(i - 3) % ctg.length]);

  // Content-guarded so re-runs don't duplicate, and existing copies are
  // relocated to the author's (Bangladesh) coordinates.
  console.log('Seeding posts…');
  for (let i = 0; i < POSTS.length; i++) {
    const author = postAuthor(i);
    const existingPosts = await db.select().from(posts).where(eq(posts.content, POSTS[i]));
    if (existingPosts.length) {
      // Reassign to the correct-city author + coords (consolidates any old copies).
      await db.update(posts).set({ userId: author.id, latitude: author.lat, longitude: author.lng }).where(eq(posts.content, POSTS[i]));
      continue;
    }
    await db.insert(posts).values({
      id: randomUUID(),
      userId: author.id,
      content: POSTS[i],
      latitude: author.lat,
      longitude: author.lng,
      createdAt: new Date(Date.now() - i * 7 * 60 * 1000),
      commentCount: 0,
    });
  }

  // A couple of replies on every post (same-city repliers), idempotent — skip a
  // post that already has comments. Sets commentCount to match (the server keeps
  // it in sync on live comments; the seed mirrors that).
  console.log('Seeding replies…');
  const REPLIES = [
    'Same here — which spot?', 'I am in. What time?', 'Bring strong opinions and I will bring snacks.',
    'This is exactly my kind of evening.', 'Saving this. Count me in next time.', 'Finally someone said it.',
  ];
  for (let i = 0; i < POSTS.length; i++) {
    const [post] = await db.select().from(posts).where(eq(posts.content, POSTS[i])).limit(1);
    if (!post) continue;
    const existingComments = await db.select().from(postComments).where(eq(postComments.postId, post.id)).limit(1);
    if (existingComments.length) continue;
    const author = postAuthor(i);
    const repliers = created.filter((c) => c.id !== post.userId && c.city === author.city).slice(0, 2);
    if (!repliers.length) continue;
    await db.insert(postComments).values(repliers.map((r, k) => ({
      id: randomUUID(), postId: post.id, userId: r.id,
      content: REPLIES[(i * 2 + k) % REPLIES.length], createdAt: new Date(),
    })));
    await db.update(posts).set({ commentCount: repliers.length }).where(sql`id = ${post.id}`);
  }

  // A DM thread between QuietPenguin and MossyOwl — skip if the opening line already exists.
  console.log('Seeding a DM thread…');
  const a = created[0].id, b = created[1].id;
  const thread = [
    { from: a, to: b, content: 'Hi! Saw your roastery note — which one names beans after poets?' },
    { from: b, to: a, content: 'The little place on Carmine. Ask for the Borges.' },
    { from: a, to: b, content: 'Going tomorrow at 11. Bring strong opinions.' },
  ];
  const existingThread = await db.select().from(messages)
    .where(and(eq(messages.senderId, a), eq(messages.receiverId, b), eq(messages.content, thread[0].content))).limit(1);
  if (!existingThread.length) {
    for (let i = 0; i < thread.length; i++) {
      await db.insert(messages).values({
        id: randomUUID(),
        senderId: thread[i].from,
        receiverId: thread[i].to,
        content: thread[i].content,
        isRead: i < thread.length - 1,
        createdAt: new Date(Date.now() - (thread.length - i) * 60 * 1000),
      });
    }
  } else {
    console.log('  · DM thread exists, skipping');
  }

  console.log(`\nDone. ${created.length} mock users ready.`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
