import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { users, posts, appMigrations } from "@shared/schema";
import { eq } from "drizzle-orm";
import { backfillPostLocationSnapshot } from "../../server/migrations/backfillPostLocationSnapshot";

beforeEach(async () => { await resetDb(); });

async function seedUser(fields: Partial<typeof users.$inferInsert> = {}) {
  const [u] = await db.insert(users).values({ username: `mig_${Math.random().toString(36).slice(2, 8)}`, ...fields }).returning();
  return u;
}
async function seedBarePost(userId: string, fields: Partial<typeof posts.$inferInsert> = {}) {
  const [p] = await db.insert(posts).values({ userId, content: "pre-migration post", ...fields }).returning();
  return p;
}

describe("backfillPostLocationSnapshot", () => {
  it("cleans (0,0) Null Island sentinels on users and posts, then backfills city snapshots", async () => {
    // A web user who 'turned location off' — the old toggle wrote (0,0):
    const nullIslander = await seedUser({ latitude: 0, longitude: 0 });
    const niPost = await seedBarePost(nullIslander.id, { latitude: 0, longitude: 0 });
    // A city user whose old posts predate the snapshot columns:
    const dhakan = await seedUser({ city: "Dhaka", country: "Bangladesh", latitude: 23.8103, longitude: 90.4125 });
    const dhakaPost = await seedBarePost(dhakan.id, { latitude: 23.8103, longitude: 90.4125 });
    // A legitimate located user who must be untouched:
    const cali = await seedUser({ latitude: 36.7783, longitude: -119.4179 });
    const caliPost = await seedBarePost(cali.id, { latitude: 36.7783, longitude: -119.4179 });

    await backfillPostLocationSnapshot();

    const [ni] = await db.select().from(users).where(eq(users.id, nullIslander.id));
    expect(ni.latitude).toBeNull(); expect(ni.longitude).toBeNull();
    const [nip] = await db.select().from(posts).where(eq(posts.id, niPost.id));
    expect(nip.latitude).toBeNull(); expect(nip.longitude).toBeNull();
    expect(nip.city).toBeNull(); // global because the (0,0) author has no city — the backfill's u.city IS NOT NULL filter skips them (the cleanup/backfill ordering is inert: they touch disjoint columns)

    const [dp] = await db.select().from(posts).where(eq(posts.id, dhakaPost.id));
    expect(dp.city).toBe("Dhaka"); expect(dp.country).toBe("Bangladesh");

    const [cp] = await db.select().from(posts).where(eq(posts.id, caliPost.id));
    expect(cp.latitude).toBeCloseTo(36.7783, 3); expect(cp.city).toBeNull();

    const markers = await db.select().from(appMigrations);
    expect(markers.map(m => m.name)).toContain("post_location_snapshot_backfill");
  });

  it("is one-shot: a second run does not re-stamp posts made after an author changed city", async () => {
    const author = await seedUser({ city: null, country: null });
    const globalPost = await seedBarePost(author.id); // legitimately all-null → global
    await backfillPostLocationSnapshot();
    // Author later picks a city; a re-run must NOT stamp the old global post.
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, author.id));
    await backfillPostLocationSnapshot();
    const [gp] = await db.select().from(posts).where(eq(posts.id, globalPost.id));
    expect(gp.city).toBeNull(); expect(gp.country).toBeNull();
  });
});
