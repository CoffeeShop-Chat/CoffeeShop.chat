import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, messages, userRatings } from "@shared/schema";
import { storage } from "../../server/storage";
import { securityLogger } from "../../server/logger";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function seedUser(username: string, registered = true) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}

async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("POST /api/ratings authz", () => {
  it("403 third-party rating: cannot rate a user who is not the conversation partner", async () => {
    const a = await seedUser("ratings_a");
    const b = await seedUser("ratings_b");
    const c = await seedUser("ratings_c");

    // B sent a message to A — establishes a B↔A conversation
    await db.insert(messages).values({ senderId: b.user.id, receiverId: a.user.id, content: "hi" });

    // A tries to rate C while claiming B as conversationPartner — ratedUserId !== conversationPartnerId
    const r = await request(app)
      .post("/api/ratings")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .set("x-csrf-token", await csrf(a.sessionToken))
      .send({ ratedUserId: c.user.id, conversationPartnerId: b.user.id, rating: 1 });

    expect(r.status).toBe(403);

    // No rating row should exist for C
    const rows = await db.select().from(userRatings).where(eq(userRatings.ratedUserId, c.user.id));
    expect(rows).toHaveLength(0);
  });

  it("400 self-rating: cannot rate yourself", async () => {
    const a = await seedUser("ratings_self");

    const r = await request(app)
      .post("/api/ratings")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .set("x-csrf-token", await csrf(a.sessionToken))
      .send({ ratedUserId: a.user.id, conversationPartnerId: a.user.id, rating: 5 });

    expect(r.status).toBe(400);
  });

  it("200 happy path: can rate the conversation partner after they sent a message first", async () => {
    const a = await seedUser("ratings_happy_a");
    const b = await seedUser("ratings_happy_b");

    // B sent a message to A — B is the first sender so A is eligible to rate B
    await db.insert(messages).values({ senderId: b.user.id, receiverId: a.user.id, content: "hi" });

    const r = await request(app)
      .post("/api/ratings")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .set("x-csrf-token", await csrf(a.sessionToken))
      .send({ ratedUserId: b.user.id, conversationPartnerId: b.user.id, rating: 4 });

    expect(r.status).toBe(200);

    // Exactly one rating row for B
    const rows = await db.select().from(userRatings).where(eq(userRatings.ratedUserId, b.user.id));
    expect(rows).toHaveLength(1);
  });
});

// Found on production 2026-12-26: this route alone logged the address itself.
it("logs a rating with the hashed address, never a readable one", async () => {
  const a = await seedUser("ratings_log_a");
  const b = await seedUser("ratings_log_b");
  await db.insert(messages).values({ senderId: b.user.id, receiverId: a.user.id, content: "hi" });
  const log = vi.spyOn(securityLogger, "info");
  await request(app)
    .post("/api/ratings")
    .set("Cookie", `sessionToken=${a.sessionToken}`)
    .set("x-csrf-token", await csrf(a.sessionToken))
    .send({ ratedUserId: b.user.id, conversationPartnerId: b.user.id, rating: 4 })
    .expect(200);
  const entry = log.mock.calls.find(([event]) => (event as unknown) === "USER_RATED")?.[1] as { ipAddress: string };
  log.mockRestore();
  expect(entry.ipAddress).toMatch(/^[0-9a-f]{64}$/);
  const [row] = await db.select().from(userRatings).where(eq(userRatings.ratedUserId, b.user.id));
  expect(entry.ipAddress).toBe(row.ipAddress);
});
