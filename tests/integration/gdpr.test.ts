import { sessionFromCookie } from "../helpers/auth";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, inviteRequests, posts, postLikes, postComments, userCredentials } from "@shared/schema";
import { storage } from "../../server/storage";
import { createInviteRequest } from "../../server/inviteRequests";

let app: Express;

beforeAll(async () => {
  ({ app } = await createApp());
});
beforeEach(async () => {
  await resetDb();
  // In-memory createUserLimiter (5/hr/IP) survives resetDb; this file signs up
  // more than 5 users across its tests (same pattern as inviteGate.test.ts).
  const { createUserLimiter } = await import("../../server/security");
  for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (createUserLimiter as any).resetKey(ip);
  }
});

async function newUser(username: string) {
  const res = await request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["Music"], ageAttested: true });
  return { id: res.body.user.id as string, token: sessionFromCookie(res) };
}

async function csrfFor(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("GDPR account erasure (DELETE /api/users/me)", () => {
  it("deletes the caller's account and invalidates the session", async () => {
    const u = await newUser("erase_me");
    const csrf = await csrfFor(u.token);

    const del = await request(app)
      .delete("/api/users/me")
      .set("Cookie", `sessionToken=${u.token}`)
      .set("X-CSRF-Token", csrf);
    expect(del.status).toBe(200);
    // What is said must match what is kept: a copy of reported material stays
    // for safety review, so the reply does not claim "all data" is gone.
    expect(del.body.message).toBe("Account deleted. Your profile and your content have been removed.");

    // Session is gone → the old token no longer authenticates.
    const after = await request(app)
      .get("/api/csrf-token")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(after.status).toBe(401);

    // The profile is gone → fetching it 404s.
    const gone = await request(app).get(`/api/users/${u.id}`).set("Cookie", `sessionToken=${u.token}`);
    expect(gone.status).toBe(401); // unauthenticated now (session deleted)
  });

  it("requires a CSRF token", async () => {
    const u = await newUser("erase_nocsrf");
    const del = await request(app)
      .delete("/api/users/me")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(del.status).toBe(403);
  });

  it("erases any invite_requests row matching the account's linked email", async () => {
    const u = await newUser("erase_invite_email");
    await createInviteRequest("person@example.com", "let me in");
    // Simulate the account later linking that same address (mixed case, as a
    // human might type it) via registration/magic-link.
    await db.update(users).set({ email: "Person@Example.com" }).where(eq(users.id, u.id));

    await storage.deleteUserCompletely(u.id);

    const rows = await db.select().from(inviteRequests);
    expect(rows.length).toBe(0);
  });
});

describe("GDPR erasure — invite request matched through the credentials email", () => {
  it("erases the invite request when the email lives only in user_credentials (how the app links it)", async () => {
    const u = await newUser("erase_invite_cred");
    await createInviteRequest("someone@example.com", "please");
    // The app links an email by writing user_credentials, never users.email.
    await db.insert(userCredentials).values({ userId: u.id, email: "Someone@Example.com" });

    await storage.deleteUserCompletely(u.id);

    const rows = await db.select().from(inviteRequests);
    expect(rows.length).toBe(0);
  });
});

describe("GDPR data export (GET /api/users/me/export)", () => {
  it("returns the caller's own data", async () => {
    const u = await newUser("export_me");
    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(res.status).toBe(200);
    expect(res.body.profile?.id).toBe(u.id);
    expect(res.body.profile?.username).toBe("export_me");
    expect(Array.isArray(res.body.interests)).toBe(true);
    expect(res.body.interests).toContain("Music");
    expect(Array.isArray(res.body.posts)).toBe(true);
    expect(Array.isArray(res.body.comments)).toBe(true);
    expect(Array.isArray(res.body.messages)).toBe(true);
    expect(typeof res.body.exportedAt).toBe("string");
  });

  it("includes how the person joined", async () => {
    const u = await newUser("export_joined");
    await db.update(users).set({ joinedVia: "nearby" }).where(eq(users.id, u.id));
    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(res.status).toBe(200);
    expect(res.body.profile?.joinedVia).toBe("nearby");
  });

  it("requires authentication", async () => {
    const res = await request(app).get("/api/users/me/export");
    expect(res.status).toBe(401);
  });
});

describe("GDPR export — invite request row (Article 15)", () => {
  it("includes the caller's invite request, matched by linked email (case-insensitive)", async () => {
    const u = await newUser("export_invite");
    await createInviteRequest("person@example.com", "let me in");
    await db.update(users).set({ email: "Person@Example.com" }).where(eq(users.id, u.id));
    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(res.status).toBe(200);
    expect(res.body.inviteRequest?.email).toBe("person@example.com");
    expect(res.body.inviteRequest?.status).toBe("pending");
    expect(res.body.inviteRequest?.message).toBe("let me in");
  });

  it("inviteRequest is null when the account has no matching request", async () => {
    const u = await newUser("export_noinvite");
    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${u.token}`);
    expect(res.status).toBe(200);
    expect(res.body.inviteRequest).toBeNull();
  });

  it("includes the posts the caller liked (Article 15)", async () => {
    const liker = await newUser("export_liker");
    const author = await newUser("export_liked_author");
    const [liked] = await db
      .insert(posts)
      .values({ userId: author.id, content: "a post worth liking" })
      .returning();
    const [notLiked] = await db
      .insert(posts)
      .values({ userId: author.id, content: "a post nobody liked" })
      .returning();
    await storage.likePost(liked.id, liker.id);

    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${liker.token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.likesGiven)).toBe(true);
    expect(res.body.likesGiven.map((l: any) => l.postId)).toEqual([liked.id]);
    expect(res.body.likesGiven.map((l: any) => l.postId)).not.toContain(notLiked.id);
    expect(typeof res.body.likesGiven[0].createdAt).toBe("string");
  });

  it("does not export anyone else's likes", async () => {
    const me = await newUser("export_mylikes");
    const other = await newUser("export_otherlikes");
    const [post] = await db
      .insert(posts)
      .values({ userId: me.id, content: "my own post" })
      .returning();
    await storage.likePost(post.id, other.id);

    const res = await request(app)
      .get("/api/users/me/export")
      .set("Cookie", `sessionToken=${me.token}`);

    expect(res.status).toBe(200);
    // `other` liked my post; that is *their* like, and my export must not name it.
    expect(res.body.likesGiven).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain(other.id);
  });
});

// Regression: `post_likes.user_id` and `post_comments.user_id` are ON DELETE
// CASCADE, and a cascade fires no application code. Erasing a user therefore used
// to drop their like/comment rows off OTHER people's posts while `like_count` /
// `comment_count` stayed where they were — a sticky, compounding over-count on
// posts the erased user did not even own. `deleteUserCompletely` now decrements
// the affected posts before deleting the user.
describe("GDPR erasure — denormalised counters on other people's posts", () => {
  async function countsOf(postId: string) {
    const [post] = await db.select().from(posts).where(eq(posts.id, postId));
    const likeRows = await db.select().from(postLikes).where(eq(postLikes.postId, postId));
    const commentRows = await db.select().from(postComments).where(eq(postComments.postId, postId));
    return {
      likeCount: post.likeCount ?? 0,
      likeRows: likeRows.length,
      commentCount: post.commentCount ?? 0,
      commentRows: commentRows.length,
    };
  }

  it("like_count matches the surviving rows after the liker is erased", async () => {
    const author = await newUser("drift_author");
    const liker = await newUser("drift_liker");
    const [post] = await db
      .insert(posts)
      .values({ userId: author.id, content: "someone else's post" })
      .returning();

    await storage.likePost(post.id, liker.id);
    expect(await countsOf(post.id)).toMatchObject({ likeCount: 1, likeRows: 1 });

    await storage.deleteUserCompletely(liker.id);

    const after = await countsOf(post.id);
    expect(after.likeRows).toBe(0);
    expect(after.likeCount).toBe(0);
    expect(after.likeCount).toBe(after.likeRows);
  });

  it("comment_count matches the surviving rows after the commenter is erased", async () => {
    const author = await newUser("drift_c_author");
    const commenter = await newUser("drift_c_commenter");
    const [post] = await db
      .insert(posts)
      .values({ userId: author.id, content: "someone else's post" })
      .returning();

    await storage.createPostComment({ postId: post.id, userId: commenter.id, content: "nice" });
    await storage.createPostComment({ postId: post.id, userId: commenter.id, content: "very nice" });
    expect(await countsOf(post.id)).toMatchObject({ commentCount: 2, commentRows: 2 });

    await storage.deleteUserCompletely(commenter.id);

    const after = await countsOf(post.id);
    expect(after.commentRows).toBe(0);
    expect(after.commentCount).toBe(0);
    expect(after.commentCount).toBe(after.commentRows);
  });

  it("decrements only the erased user's share — other people's likes and comments survive", async () => {
    const author = await newUser("drift_multi_author");
    const erased = await newUser("drift_multi_erased");
    const stays = await newUser("drift_multi_stays");
    const [post] = await db
      .insert(posts)
      .values({ userId: author.id, content: "a popular post" })
      .returning();

    await storage.likePost(post.id, erased.id);
    await storage.likePost(post.id, stays.id);
    await storage.createPostComment({ postId: post.id, userId: erased.id, content: "mine" });
    await storage.createPostComment({ postId: post.id, userId: stays.id, content: "theirs" });
    expect(await countsOf(post.id)).toMatchObject({ likeCount: 2, commentCount: 2 });

    await storage.deleteUserCompletely(erased.id);

    const after = await countsOf(post.id);
    expect(after.likeRows).toBe(1);
    expect(after.likeCount).toBe(1);
    expect(after.commentRows).toBe(1);
    expect(after.commentCount).toBe(1);
  });

  it("erasing a user twice over does not push a counter negative", async () => {
    const author = await newUser("drift_floor_author");
    const liker = await newUser("drift_floor_liker");
    const [post] = await db
      .insert(posts)
      .values({ userId: author.id, content: "floor check" })
      .returning();

    await storage.likePost(post.id, liker.id);
    // A counter that somehow already lags reality must floor at 0, never go below.
    await db.update(posts).set({ likeCount: 0 }).where(eq(posts.id, post.id));

    await storage.deleteUserCompletely(liker.id);

    const after = await countsOf(post.id);
    expect(after.likeCount).toBe(0);
    expect(after.likeRows).toBe(0);
  });

  it("the erasure endpoint (not just the storage call) leaves no drift", async () => {
    const author = await newUser("drift_http_author");
    const liker = await newUser("drift_http_liker");
    const [post] = await db
      .insert(posts)
      .values({ userId: author.id, content: "erased via the API" })
      .returning();
    await storage.likePost(post.id, liker.id);

    const res = await request(app)
      .delete("/api/users/me")
      .set("Cookie", `sessionToken=${liker.token}`)
      .set("x-csrf-token", await csrfFor(liker.token));
    expect(res.status).toBe(200);

    const after = await countsOf(post.id);
    expect(after.likeCount).toBe(after.likeRows);
    expect(after.likeCount).toBe(0);
  });
});
