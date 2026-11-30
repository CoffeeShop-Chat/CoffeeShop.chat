import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { posts, postLikes } from "@shared/schema";
import { storage } from "../../server/storage";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { eq } from "drizzle-orm";
import { randomUUID } from "crypto";

// Cover for post likes. The mobile heart has called POST /api/posts/:id/like
// since it was written, against a table and routes that never existed.
//
// Data layer: `post_likes` rows are the source of truth (UNIQUE(post_id, user_id)
// makes a double-like impossible in the DB, not in application code) and
// `posts.like_count` is a denormalised cache that only ever moves when a row is
// actually inserted or deleted — so it cannot double-count or go negative.
// (The one path that moves rows WITHOUT going through likePost/unlikePost is the
// ON DELETE CASCADE on account erasure; that drift is covered in gdpr.test.ts.)
//
// HTTP layer: the two toggle routes, the `likeCount`/`likedByMe` post fields, and
// the author notification — fail-soft, fire-and-forget, like-only, never for a
// self-like, and ANONYMOUS (it is never handed the liker's identity).

// The notifier is mocked at the module boundary: a test must never reach Firebase.
const { likeNotifier } = vi.hoisted(() => ({ likeNotifier: vi.fn() }));
vi.mock("../../server/notificationService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../server/notificationService")>();
  return { ...actual, sendPostLikeNotification: likeNotifier };
});

beforeEach(async () => { await resetDb(); });

async function seedPost(
  authorId: string,
  content = "likeable post",
  coords?: { latitude: number; longitude: number },
) {
  const [post] = await db
    .insert(posts)
    .values({ userId: authorId, content, ...(coords ?? {}) })
    .returning();
  return post;
}

async function likeCountOf(postId: string): Promise<number | null> {
  const [row] = await db.select().from(posts).where(eq(posts.id, postId));
  return row.likeCount ?? null;
}

async function likeRowCount(postId: string): Promise<number> {
  const rows = await db.select().from(postLikes).where(eq(postLikes.postId, postId));
  return rows.length;
}

describe("storage.likePost / unlikePost", () => {
  let me: TestUser;
  let other: TestUser;

  beforeEach(async () => {
    me = await createAuthedUser({ username: "pl_me" });
    other = await createAuthedUser({ username: "pl_other" });
  });

  it("a new post starts at likeCount 0", async () => {
    const post = await seedPost(me.id);
    expect(post.likeCount).toBe(0);
  });

  it("likes a post: { liked: true, likeCount: 1 }", async () => {
    const post = await seedPost(me.id);

    const res = await storage.likePost(post.id, me.id);

    expect(res).toEqual({ liked: true, likeCount: 1 });
    expect(await likeCountOf(post.id)).toBe(1);
    expect(await likeRowCount(post.id)).toBe(1);
  });

  it("is idempotent: liking the same post twice does not double-count", async () => {
    const post = await seedPost(me.id);
    await storage.likePost(post.id, me.id);

    // Second like: no new row, so the counter must not move. `liked: false`
    // reports that this call inserted nothing.
    const res = await storage.likePost(post.id, me.id);

    expect(res).toEqual({ liked: false, likeCount: 1 });
    expect(await likeCountOf(post.id)).toBe(1);
    expect(await likeRowCount(post.id)).toBe(1);
  });

  it("unlikes a post: { liked: false, likeCount: 0 }", async () => {
    const post = await seedPost(me.id);
    await storage.likePost(post.id, me.id);

    const res = await storage.unlikePost(post.id, me.id);

    expect(res).toEqual({ liked: false, likeCount: 0 });
    expect(await likeCountOf(post.id)).toBe(0);
    expect(await likeRowCount(post.id)).toBe(0);
  });

  it("unliking a post that was never liked leaves the count at 0 (never negative)", async () => {
    const post = await seedPost(me.id);

    const first = await storage.unlikePost(post.id, me.id);
    const second = await storage.unlikePost(post.id, me.id);

    expect(first).toEqual({ liked: false, likeCount: 0 });
    expect(second).toEqual({ liked: false, likeCount: 0 });
    expect(await likeCountOf(post.id)).toBe(0);
  });

  it("unliking twice after a like leaves the count at 0 (never negative)", async () => {
    const post = await seedPost(me.id);
    await storage.likePost(post.id, me.id);
    await storage.unlikePost(post.id, me.id);

    const res = await storage.unlikePost(post.id, me.id);

    expect(res).toEqual({ liked: false, likeCount: 0 });
    expect(await likeCountOf(post.id)).toBe(0);
    expect(await likeRowCount(post.id)).toBe(0);
  });

  it("counts a second user's like separately: likeCount 2", async () => {
    const post = await seedPost(me.id);

    expect(await storage.likePost(post.id, me.id)).toEqual({ liked: true, likeCount: 1 });
    expect(await storage.likePost(post.id, other.id)).toEqual({ liked: true, likeCount: 2 });

    expect(await likeCountOf(post.id)).toBe(2);
    expect(await likeRowCount(post.id)).toBe(2);
  });

  it("one user's unlike does not remove another user's like", async () => {
    const post = await seedPost(me.id);
    await storage.likePost(post.id, me.id);
    await storage.likePost(post.id, other.id);

    const res = await storage.unlikePost(post.id, me.id);

    expect(res).toEqual({ liked: false, likeCount: 1 });
    expect(await likeRowCount(post.id)).toBe(1);
  });

  it("survives concurrent double-likes — the DB unique constraint, not app code", async () => {
    const post = await seedPost(me.id);

    const results = await Promise.all([
      storage.likePost(post.id, me.id),
      storage.likePost(post.id, me.id),
      storage.likePost(post.id, me.id),
    ]);

    // Exactly one of the three may have actually inserted the row.
    expect(results.filter((r) => r.liked)).toHaveLength(1);
    expect(await likeCountOf(post.id)).toBe(1);
    expect(await likeRowCount(post.id)).toBe(1);
  });

  it("keeps like counts per-post", async () => {
    const a = await seedPost(me.id, "post a");
    const b = await seedPost(me.id, "post b");

    await storage.likePost(a.id, me.id);
    await storage.likePost(a.id, other.id);
    await storage.likePost(b.id, me.id);

    expect(await likeCountOf(a.id)).toBe(2);
    expect(await likeCountOf(b.id)).toBe(1);
  });

  it("cascades: deleting a post removes its like rows", async () => {
    const post = await seedPost(me.id);
    await storage.likePost(post.id, me.id);

    await db.delete(posts).where(eq(posts.id, post.id));

    expect(await likeRowCount(post.id)).toBe(0);
  });
});

describe("storage.getLikedPostIds", () => {
  let me: TestUser;
  let other: TestUser;

  beforeEach(async () => {
    me = await createAuthedUser({ username: "glp_me" });
    other = await createAuthedUser({ username: "glp_other" });
  });

  it("returns exactly the subset the user has liked", async () => {
    const a = await seedPost(me.id, "a");
    const b = await seedPost(me.id, "b");
    const c = await seedPost(me.id, "c");

    await storage.likePost(a.id, me.id);
    await storage.likePost(c.id, me.id);

    const liked = await storage.getLikedPostIds(me.id, [a.id, b.id, c.id]);

    expect(liked).toBeInstanceOf(Set);
    expect(liked.has(a.id)).toBe(true);
    expect(liked.has(b.id)).toBe(false);
    expect(liked.has(c.id)).toBe(true);
    expect(liked.size).toBe(2);
  });

  it("does not report another user's likes as mine", async () => {
    const a = await seedPost(me.id, "a");
    await storage.likePost(a.id, other.id);

    const liked = await storage.getLikedPostIds(me.id, [a.id]);

    expect(liked.size).toBe(0);
  });

  it("drops an unliked post from the set after an unlike", async () => {
    const a = await seedPost(me.id, "a");
    await storage.likePost(a.id, me.id);
    await storage.unlikePost(a.id, me.id);

    const liked = await storage.getLikedPostIds(me.id, [a.id]);

    expect(liked.size).toBe(0);
  });

  it("returns an empty Set for an empty postIds array without hitting the DB", async () => {
    // `inArray(col, [])` is a SQL error in Drizzle/Postgres — an empty feed page
    // must short-circuit, not throw.
    const liked = await storage.getLikedPostIds(me.id, []);

    expect(liked).toBeInstanceOf(Set);
    expect(liked.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

async function csrf(u: TestUser): Promise<string> {
  const res = await request(app).get("/api/csrf-token").set("Cookie", cookie(u));
  return res.body.csrfToken as string;
}
async function like(u: TestUser, postId: string) {
  return request(app).post(`/api/posts/${postId}/like`)
    .set("Cookie", cookie(u)).set("x-csrf-token", await csrf(u));
}
async function unlike(u: TestUser, postId: string) {
  return request(app).delete(`/api/posts/${postId}/like`)
    .set("Cookie", cookie(u)).set("x-csrf-token", await csrf(u));
}

describe("POST/DELETE /api/posts/:id/like", () => {
  let me: TestUser;
  let author: TestUser;

  beforeEach(async () => {
    likeNotifier.mockReset();
    likeNotifier.mockResolvedValue(true);
    me = await createAuthedUser({ username: "lr_me" });
    author = await createAuthedUser({ username: "lr_author" });
  });

  it("likes a post: 200 { likeCount: 1, liked: true }", async () => {
    const post = await seedPost(author.id);

    const res = await like(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ likeCount: 1, liked: true });
  });

  it("a repeat like is idempotent — still likeCount 1, still liked", async () => {
    const post = await seedPost(author.id);
    await like(me, post.id);

    const res = await like(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ likeCount: 1, liked: true });
    expect(await likeRowCount(post.id)).toBe(1);
  });

  it("unlikes a post: 200 { likeCount: 0, liked: false }", async () => {
    const post = await seedPost(author.id);
    await like(me, post.id);

    const res = await unlike(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ likeCount: 0, liked: false });
    expect(await likeRowCount(post.id)).toBe(0);
  });

  it("unliking a post that was never liked stays at 0 and never goes negative", async () => {
    const post = await seedPost(author.id);

    const res = await unlike(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ likeCount: 0, liked: false });
    expect(await likeCountOf(post.id)).toBe(0);
  });

  it("401s without a session", async () => {
    const post = await seedPost(author.id);

    expect((await request(app).post(`/api/posts/${post.id}/like`)).status).toBe(401);
    expect((await request(app).delete(`/api/posts/${post.id}/like`)).status).toBe(401);
  });

  it("403s without a CSRF token", async () => {
    const post = await seedPost(author.id);

    const res = await request(app).post(`/api/posts/${post.id}/like`).set("Cookie", cookie(me));

    expect(res.status).toBe(403);
    expect(await likeRowCount(post.id)).toBe(0);
  });

  it("404s a non-uuid id instead of 500ing", async () => {
    const res = await request(app).post("/api/posts/foo/like")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me));

    expect(res.status).toBe(404);
  });

  it("404s an unknown post id", async () => {
    const res = await like(me, randomUUID());
    expect(res.status).toBe(404);
  });

  it("404s a post whose author I have ignored (both verbs)", async () => {
    const blocked = await createAuthedUser({ username: "lr_blocked" });
    const post = await seedPost(blocked.id);
    await storage.ignoreUser(me.id, blocked.id);

    expect((await like(me, post.id)).status).toBe(404);
    expect((await unlike(me, post.id)).status).toBe(404);
    expect(await likeRowCount(post.id)).toBe(0);
  });

  it("404s a post whose author has ignored me — the reverse direction (both verbs)", async () => {
    const blocker = await createAuthedUser({ username: "lr_blocker" });
    const post = await seedPost(blocker.id);
    await storage.ignoreUser(blocker.id, me.id);

    expect((await like(me, post.id)).status).toBe(404);
    expect((await unlike(me, post.id)).status).toBe(404);
    expect(await likeRowCount(post.id)).toBe(0);
  });

  it("an anonymous (unregistered) session can like — no registration gate", async () => {
    const post = await seedPost(author.id);
    // createAuthedUser makes an unregistered, anonymous user.
    const res = await like(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body.liked).toBe(true);
  });

  it("the like response carries no coordinates and no liker identities", async () => {
    const post = await seedPost(author.id, "located", { latitude: 51.5074, longitude: -0.1278 });
    const second = await createAuthedUser({ username: "lr_second" });
    await like(second, post.id);

    const res = await like(me, post.id);

    // The count alone — never a "who liked this" list.
    expect(Object.keys(res.body).sort()).toEqual(["likeCount", "liked"]);
    expect(JSON.stringify(res.body)).not.toContain(second.id);
    expect(JSON.stringify(res.body)).not.toContain(second.username);
  });

  it("404s (not 500s) when the post is deleted between the visibility check and the insert", async () => {
    const post = await seedPost(author.id);
    // The real race: `loadVisiblePost` sees the post, the author deletes it, and
    // the like row's FK to a now-gone post fails (SQLSTATE 23503). Simulated by
    // having the row vanish while the request is in flight.
    const realLikePost = storage.likePost.bind(storage);
    const spy = vi.spyOn(storage, "likePost").mockImplementationOnce(async (postId, userId) => {
      await db.delete(posts).where(eq(posts.id, postId));
      return realLikePost(postId, userId); // the real insert, now against a gone post
    });

    const res = await like(me, post.id);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Post not found" });
    spy.mockRestore();
  });
});

describe("post-like notification", () => {
  let me: TestUser;
  let author: TestUser;

  beforeEach(async () => {
    likeNotifier.mockReset();
    likeNotifier.mockResolvedValue(true);
    me = await createAuthedUser({ username: "ln_me" });
    author = await createAuthedUser({ username: "ln_author" });
  });

  it("notifies the post author on a like", async () => {
    const post = await seedPost(author.id);

    await like(me, post.id);

    expect(likeNotifier).toHaveBeenCalledTimes(1);
    // Author + post, and NOTHING else: the notifier is not even handed the
    // liker's identity (see the anonymity test below).
    expect(likeNotifier).toHaveBeenCalledWith(author.id, post.id);
  });

  it("the push is anonymous — the liker's identity is never passed to it", async () => {
    const post = await seedPost(author.id);

    await like(me, post.id);

    expect(likeNotifier).toHaveBeenCalledTimes(1);
    const args = likeNotifier.mock.calls[0];
    // The author could otherwise rebuild the complete list of who liked their
    // post from notification history — exactly what withholding a liker list is
    // meant to prevent. Neither the liker's username nor their id may travel.
    expect(args).not.toContain(me.username);
    expect(args).not.toContain(me.id);
    expect(JSON.stringify(args)).not.toContain(me.username);
    expect(JSON.stringify(args)).not.toContain(me.id);
  });

  it("does not wait for the push to answer the like (fire-and-forget)", async () => {
    const post = await seedPost(author.id);
    // A push that never settles — e.g. FCM hanging. The like must not hang with it.
    likeNotifier.mockReturnValueOnce(new Promise(() => {}));

    const res = await like(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ likeCount: 1, liked: true });
    // Still issued synchronously in the handler — dropped, not skipped.
    expect(likeNotifier).toHaveBeenCalledTimes(1);
  });

  it("does not notify on a self-like", async () => {
    const post = await seedPost(me.id);

    const res = await like(me, post.id);

    expect(res.status).toBe(200);
    expect(likeNotifier).not.toHaveBeenCalled();
  });

  it("does not notify on an unlike", async () => {
    const post = await seedPost(author.id);
    await like(me, post.id);
    likeNotifier.mockClear();

    await unlike(me, post.id);

    expect(likeNotifier).not.toHaveBeenCalled();
  });

  it("does not re-notify when the like was already there (idempotent no-op)", async () => {
    const post = await seedPost(author.id);
    await like(me, post.id);
    likeNotifier.mockClear();

    await like(me, post.id);

    expect(likeNotifier).not.toHaveBeenCalled();
  });

  it("is fail-soft: a push failure never fails the like", async () => {
    const post = await seedPost(author.id);
    likeNotifier.mockRejectedValueOnce(new Error("FCM is down"));

    const res = await like(me, post.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ likeCount: 1, liked: true });
    // The like itself is durable regardless of the push.
    expect(await likeRowCount(post.id)).toBe(1);
  });
});

describe("likeCount / likedByMe on the post payloads", () => {
  let me: TestUser;
  let other: TestUser;

  beforeEach(async () => {
    likeNotifier.mockReset();
    likeNotifier.mockResolvedValue(true);
    me = await createAuthedUser({ username: "lp_me" });
    other = await createAuthedUser({ username: "lp_other" });
  });

  for (const endpoint of ["/api/posts/global", "/api/posts/local"]) {
    it(`${endpoint} carries likeCount + likedByMe, scoped to the caller`, async () => {
      const post = await seedPost(other.id, "feed post");
      await storage.likePost(post.id, me.id);
      await storage.likePost(post.id, other.id);

      const mine = await request(app).get(endpoint).set("Cookie", cookie(me));
      expect(mine.status).toBe(200);
      const forMe = mine.body.find((p: any) => p.id === post.id);
      expect(forMe.likeCount).toBe(2);
      expect(forMe.likedByMe).toBe(true);

      const third = await createAuthedUser({ username: `lp_third_${endpoint.split("/").pop()}` });
      const theirs = await request(app).get(endpoint).set("Cookie", cookie(third));
      const forThem = theirs.body.find((p: any) => p.id === post.id);
      expect(forThem.likeCount).toBe(2);
      expect(forThem.likedByMe).toBe(false);
    });
  }

  it("GET /api/posts/:id carries likeCount + likedByMe", async () => {
    const post = await seedPost(other.id);
    await storage.likePost(post.id, me.id);

    const mine = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));
    expect(mine.status).toBe(200);
    expect(mine.body.post.likeCount).toBe(1);
    expect(mine.body.post.likedByMe).toBe(true);

    const theirs = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(other));
    expect(theirs.body.post.likeCount).toBe(1);
    expect(theirs.body.post.likedByMe).toBe(false);
  });

  it("computes likedByMe with ONE batched query per feed page, not one per post", async () => {
    for (let i = 0; i < 3; i++) await seedPost(other.id, `batched ${i}`);
    const spy = vi.spyOn(storage, "getLikedPostIds");

    const res = await request(app).get("/api/posts/global").set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(3);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("the feed payloads still carry no coordinates and no liker identities", async () => {
    const post = await seedPost(other.id, "located feed post", { latitude: 51.5074, longitude: -0.1278 });
    await storage.likePost(post.id, other.id);

    // Snapshot model: a post carrying coordinates is ineligible for /global, so
    // read /local — the no-location viewer's fallback serves every post, keeping
    // the real-coordinate strip check meaningful.
    const res = await request(app).get("/api/posts/local").set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    const feedPost = res.body.find((p: any) => p.id === post.id);
    expect(feedPost.latitude).toBeUndefined();
    expect(feedPost.longitude).toBeUndefined();
    expect(feedPost.author.latitude).toBeUndefined();
    expect(feedPost.author.longitude).toBeUndefined();
    // The count is public; the likers are not.
    expect(feedPost.likes).toBeUndefined();
    expect(feedPost.likedBy).toBeUndefined();
  });
});
