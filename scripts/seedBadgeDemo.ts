// Local-only visual-QA seed for the trivia badge UI. NOT for production.
// Usage (server must be running so the table exists):
//   npx tsx --env-file=.env scripts/seedBadgeDemo.ts nearby
//   npx tsx --env-file=.env scripts/seedBadgeDemo.ts me <userId>
//   npx tsx --env-file=.env scripts/seedBadgeDemo.ts register <userId> <true|false>
//   npx tsx --env-file=.env scripts/seedBadgeDemo.ts clean   (removes demo badges;
//     deletes only the demo user rows created in the last few hours, so a
//     pre-existing mock user reused by `nearby` keeps its account + posts)
import { storage } from "../server/storage";
import { db } from "../server/db";
import { users, userCategoryStats, anonymousSessions } from "@shared/schema";
import { eq } from "drizzle-orm";

const CITY = "Dhaka";
const COUNTRY = "Bangladesh";
const NOW = new Date();
const RECENT = new Date(NOW.getTime() - 2 * 24 * 3600 * 1000);
const STALE = new Date(NOW.getTime() - 40 * 24 * 3600 * 1000); // > 30-day window → dormant

type Spec = { interest: string; answers: number; correct: number; at?: Date };

async function setLocationActive(userId: string, registered: boolean) {
  await db.update(users)
    .set({ city: CITY, country: COUNTRY, lastActive: NOW, ghostMode: false, isRegistered: registered })
    .where(eq(users.id, userId));
}

async function setBadges(userId: string, specs: Spec[]) {
  await db.delete(userCategoryStats).where(eq(userCategoryStats.userId, userId));
  for (const s of specs) {
    await db.insert(userCategoryStats).values({
      userId,
      interest: s.interest,
      answerCount: s.answers,
      correctCount: s.correct,
      duelsPlayed: Math.max(1, Math.ceil(s.answers / 5)),
      lastQualifyingDuelAt: s.at ?? RECENT,
      updatedAt: NOW,
    });
  }
}

async function ensureNearbyUser(username: string, badges: Spec[]) {
  const existing = await db.select().from(users).where(eq(users.username, username));
  let u = existing[0];
  if (!u) {
    u = await storage.createUser({
      username, isRegistered: true,
      latitude: null, longitude: null, city: CITY, country: COUNTRY,
      ageRange: "26-35", gender: "Prefer not to say",
    } as any);
  }
  await setLocationActive(u.id, true);
  await setBadges(u.id, badges);
  console.log(`  ${username.padEnd(16)} ${u.id}  (${badges.length} active badge${badges.length === 1 ? "" : "s"})`);
  return u;
}

// Active badge = answers>=100, correct/answers>=0.8, fresh. Primary = highest correctCount.
const ACTIVE = (interest: string, correct = 95, answers = 110): Spec => ({ interest, answers, correct, at: RECENT });

async function main() {
  const [cmd, arg, arg2] = process.argv.slice(2);

  if (cmd === "nearby") {
    console.log("Seeding nearby (Dhaka) badge holders:");
    await ensureNearbyUser("VelvetFox", [ACTIVE("Movies", 190, 210), ACTIVE("Technology", 150), ACTIVE("Science", 120)]);
    await ensureNearbyUser("QuietPenguin12", [
      ACTIVE("Philosophy", 240, 260), ACTIVE("Music", 150), ACTIVE("Science", 130), ACTIVE("Movies", 120),
      ACTIVE("Travel", 115), ACTIVE("Food", 110), ACTIVE("Art", 105),
    ]);
    await ensureNearbyUser("MossyOwl", [ACTIVE("Food", 130, 150)]);
    await ensureNearbyUser("PlainJay", []); // no badges — proves badge-holders sort first
    console.log("Done.");
  } else if (cmd === "me") {
    if (!arg) throw new Error("me <userId> required");
    await setLocationActive(arg, false); // anon by default → shows the unregistered banner
    await setBadges(arg, [
      { interest: "Technology", answers: 100, correct: 88, at: RECENT }, // earned (active)
      { interest: "Science", answers: 73, correct: 59, at: RECENT },     // in-progress (none) 81%
      { interest: "Art", answers: 100, correct: 84, at: STALE },         // dormant
      { interest: "Movies", answers: 41, correct: 31, at: RECENT },      // in-progress (none) 76%
    ]);
    console.log(`Seeded own progress for ${arg} (Dhaka, unregistered): Technology=earned, Science/Movies=in-progress, Art=dormant`);
  } else if (cmd === "register") {
    if (!arg) throw new Error("register <userId> <true|false> required");
    await db.update(users).set({ isRegistered: arg2 === "true" }).where(eq(users.id, arg));
    console.log(`Set isRegistered=${arg2 === "true"} for ${arg}`);
  } else if (cmd === "clean") {
    const names = ["VelvetFox", "QuietPenguin12", "MossyOwl", "PlainJay", "FastDeer76"];
    const cutoff = new Date(Date.now() - 4 * 3600 * 1000); // "created this session"
    console.log("Cleaning demo badge data:");
    for (const n of names) {
      const rows = await db.select().from(users).where(eq(users.username, n));
      if (rows.length === 0) { console.log(`  ${n.padEnd(16)} not found`); continue; }
      for (const u of rows) {
        await db.delete(userCategoryStats).where(eq(userCategoryStats.userId, u.id));
        if (u.createdAt && new Date(u.createdAt) > cutoff) {
          // anonymous_sessions FK restricts (no cascade) — clear it first.
          await db.delete(anonymousSessions).where(eq(anonymousSessions.userId, u.id));
          await db.delete(users).where(eq(users.id, u.id));
          console.log(`  ${n.padEnd(16)} removed user + badges (created this session)`);
        } else {
          console.log(`  ${n.padEnd(16)} removed badges only (pre-existing user kept)`);
        }
      }
    }
    console.log("Done.");
  } else {
    throw new Error("usage: nearby | me <userId> | register <userId> <true|false>");
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
