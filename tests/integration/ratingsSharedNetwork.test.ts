import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { userRatings } from "@shared/schema";

// Ratings were unique per (hashed IP, rated user). In a café everyone shares
// one IP, so the second person's rating failed the constraint, submitRating
// swallowed the error, and the API still answered "Rating submitted" (found
// from a 5-user test, 2026-12-16). One rating per rater and rated user is the
// rule; the IP is kept as an abuse signal only.
beforeEach(async () => { await resetDb(); });

const SAME_NETWORK = "hashed-cafe-ip";

describe("ratings from people on the same network", () => {
  it("two people on one IP can both rate the same person", async () => {
    const rated = await createAuthedUser();
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const ra = await storage.submitRating({ raterId: a.id, ratedUserId: rated.id, conversationPartnerId: rated.id, rating: 5, ipAddress: SAME_NETWORK } as any);
    const rb = await storage.submitRating({ raterId: b.id, ratedUserId: rated.id, conversationPartnerId: rated.id, rating: 3, ipAddress: SAME_NETWORK } as any);
    expect(ra).not.toBeNull();
    expect(rb).not.toBeNull();
    expect(await db.select().from(userRatings).where(eq(userRatings.ratedUserId, rated.id))).toHaveLength(2);
  });

  it("one person rating again updates their rating instead of adding one", async () => {
    const rated = await createAuthedUser();
    const a = await createAuthedUser();
    await storage.submitRating({ raterId: a.id, ratedUserId: rated.id, conversationPartnerId: rated.id, rating: 2, ipAddress: SAME_NETWORK } as any);
    await storage.submitRating({ raterId: a.id, ratedUserId: rated.id, conversationPartnerId: rated.id, rating: 4, ipAddress: "elsewhere" } as any);
    const rows = await db.select().from(userRatings).where(eq(userRatings.ratedUserId, rated.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].rating).toBe(4);
  });
});
