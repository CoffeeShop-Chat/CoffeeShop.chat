import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, posts } from "@shared/schema";
import { storage } from "../../server/storage";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { eq } from "drizzle-orm";
import { randomUUID } from "crypto";

// Regression cover for GET /api/posts/:id — the endpoint the mobile
// post-details screen (Feed → comment icon) fetches. It did not exist, so every
// tap 404'd into "Error loading post".

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function seedPost(
  authorId: string,
  content = "hello from the feed",
  coords?: { latitude: number; longitude: number },
) {
  const [post] = await db
    .insert(posts)
    .values({ userId: authorId, content, ...(coords ?? {}) })
    .returning();
  return post;
}

describe("GET /api/posts/:id", () => {
  let me: TestUser;
  beforeEach(async () => { me = await createAuthedUser({ username: "pd_me" }); });

  it("returns the post with its author and comments", async () => {
    const post = await seedPost(me.id, "post details body");
    await storage.createPostComment({ postId: post.id, userId: me.id, content: "first comment" });
    await storage.createPostComment({ postId: post.id, userId: me.id, content: "second comment" });

    const res = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    expect(res.body.post.id).toBe(post.id);
    expect(res.body.post.content).toBe("post details body");
    expect(res.body.post.author.id).toBe(me.id);
    expect(res.body.comments).toHaveLength(2);
    expect(res.body.comments.map((c: any) => c.content)).toContain("first comment");
  });

  it("never leaks raw coordinates — neither the author's nor the post's own", async () => {
    const [author] = await db.insert(users).values({
      username: "pd_located", latitude: 51.5074, longitude: -0.1278,
    }).returning();
    // The `posts` table carries its own lat/lng, copied from the author at
    // creation time — a second coordinate channel next to the author object.
    const post = await seedPost(author.id, "located post", {
      latitude: 51.5074, longitude: -0.1278,
    });

    const res = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    expect(res.body.post.author.latitude).toBeUndefined();
    expect(res.body.post.author.longitude).toBeUndefined();
    expect(res.body.post.latitude).toBeUndefined();
    expect(res.body.post.longitude).toBeUndefined();
  });

  it("sanitizes the comment authors too", async () => {
    const [commenter] = await db.insert(users).values({
      username: "pd_commenter", email: "pd_commenter@example.com",
      latitude: 51.5074, longitude: -0.1278,
    }).returning();
    const post = await seedPost(me.id);
    await storage.createPostComment({ postId: post.id, userId: commenter.id, content: "hi" });

    const res = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    expect(res.body.comments).toHaveLength(1);
    const author = res.body.comments[0].author;
    expect(author.username).toBe("pd_commenter");
    expect(author.latitude).toBeUndefined();
    expect(author.longitude).toBeUndefined();
    expect(author.email).toBeUndefined();
  });

  it("404s for an unknown post id", async () => {
    const res = await request(app).get(`/api/posts/${randomUUID()}`).set("Cookie", cookie(me));
    expect(res.status).toBe(404);
  });

  it("401s without a session", async () => {
    const post = await seedPost(me.id);
    const res = await request(app).get(`/api/posts/${post.id}`);
    expect(res.status).toBe(401);
  });

  it("404s for a non-uuid id instead of 500ing", async () => {
    // 'foo' would reach Postgres as a malformed uuid literal (22P02) and the
    // catch-all would turn that into a 500.
    const res = await request(app).get("/api/posts/foo").set("Cookie", cookie(me));
    expect(res.status).toBe(404);
  });

  it("404s a post whose author I have ignored", async () => {
    const blocked = await createAuthedUser({ username: "pd_blocked" });
    const post = await seedPost(blocked.id);
    await storage.ignoreUser(me.id, blocked.id);

    const res = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));
    expect(res.status).toBe(404);
  });

  it("404s a post whose author has ignored me (reverse direction)", async () => {
    const blocker = await createAuthedUser({ username: "pd_blocker" });
    const post = await seedPost(blocker.id);
    await storage.ignoreUser(blocker.id, me.id);

    const res = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));
    expect(res.status).toBe(404);
  });

  it("hides comments from users on either side of an ignore", async () => {
    const blocked = await createAuthedUser({ username: "pd_c_blocked" });
    const blocker = await createAuthedUser({ username: "pd_c_blocker" });
    const friend = await createAuthedUser({ username: "pd_c_friend" });
    const post = await seedPost(me.id);

    await storage.createPostComment({ postId: post.id, userId: blocked.id, content: "from blocked" });
    await storage.createPostComment({ postId: post.id, userId: blocker.id, content: "from blocker" });
    await storage.createPostComment({ postId: post.id, userId: friend.id, content: "from friend" });

    await storage.ignoreUser(me.id, blocked.id);   // I ignored them
    await storage.ignoreUser(blocker.id, me.id);   // they ignored me

    const res = await request(app).get(`/api/posts/${post.id}`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    const contents = res.body.comments.map((c: any) => c.content);
    expect(contents).toEqual(["from friend"]);
  });

  it("does not shadow the literal /api/posts/global and /api/posts/local feeds", async () => {
    // ':id' is registered after the literal feed routes; if that order ever
    // regresses, Express matches ':id' first and 'global'/'local' fall into the
    // ':id' handler, where the non-uuid guard 404s them.
    await seedPost(me.id);

    const global = await request(app).get("/api/posts/global").set("Cookie", cookie(me));
    expect(global.status).toBe(200);
    expect(Array.isArray(global.body)).toBe(true);

    const local = await request(app).get("/api/posts/local").set("Cookie", cookie(me));
    expect(local.status).toBe(200);
    expect(Array.isArray(local.body)).toBe(true);
  });
});

describe("POST /api/posts never echoes back raw coordinates", () => {
  // The create-post route copies the author's lat/lng onto the new `posts` row and
  // used to return that row verbatim. They are the caller's own coordinates, but at
  // full precision (self-coords are rounded to ~0.001° everywhere else) — and the
  // created post re-enters the client's post data path, so it must be stripped like
  // every other post payload.
  let me: TestUser;
  let csrf: string;

  beforeEach(async () => {
    me = await createAuthedUser({ username: "cp_me" });
    await db.update(users)
      .set({ latitude: 51.50741234, longitude: -0.12781234 })
      .where(eq(users.id, me.id));
    csrf = await storage.generateCsrfToken(me.id, me.sessionToken);
  });

  it("strips the post's own latitude/longitude and sanitizes the author", async () => {
    const res = await request(app)
      .post("/api/posts")
      .set("Cookie", cookie(me))
      .set("X-CSRF-Token", csrf)
      .send({ content: "a post from a located user" });

    expect(res.status).toBe(200);
    expect(res.body.id).toBeDefined();
    expect(res.body.content).toBe("a post from a located user");

    expect(res.body.latitude).toBeUndefined();
    expect(res.body.longitude).toBeUndefined();

    // Author is still there, and still sanitized exactly as before.
    expect(res.body.author.id).toBe(me.id);
    expect(res.body.author.username).toBe("cp_me");
    expect(res.body.author.latitude).toBeUndefined();
    expect(res.body.author.longitude).toBeUndefined();
    expect(res.body.author.email).toBeUndefined();
  });

  it("still persists the coordinates on the row (only the response is stripped)", async () => {
    const res = await request(app)
      .post("/api/posts")
      .set("Cookie", cookie(me))
      .set("X-CSRF-Token", csrf)
      .send({ content: "stored with coords" });

    expect(res.status).toBe(200);
    const [row] = await db.select().from(posts).where(eq(posts.id, res.body.id));
    expect(Number(row.latitude)).toBeCloseTo(51.50741234, 4);
    expect(Number(row.longitude)).toBeCloseTo(-0.12781234, 4);
  });
});

describe("post feeds never carry raw coordinates", () => {
  let me: TestUser;
  beforeEach(async () => { me = await createAuthedUser({ username: "feed_me" }); });

  // The feeds explicitly select posts.latitude/posts.longitude. The clients render
  // only the server-computed `distance`, so the raw pair must not reach them.
  // Snapshot model: a post carrying coordinates is ineligible for /global, so seed
  // one located post (reaches /local via the no-location viewer's fallback) and one
  // location-free post (reaches /global) — both feeds stay non-empty.
  for (const endpoint of ["/api/posts/global", "/api/posts/local"]) {
    it(`strips latitude/longitude from ${endpoint}`, async () => {
      await seedPost(me.id, "a located post", { latitude: 51.5074, longitude: -0.1278 });
      await seedPost(me.id, "a location-free post");

      const res = await request(app).get(endpoint).set("Cookie", cookie(me));

      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(0);
      for (const post of res.body) {
        expect(post.latitude).toBeUndefined();
        expect(post.longitude).toBeUndefined();
        expect(post.author.latitude).toBeUndefined();
        expect(post.author.longitude).toBeUndefined();
      }
    });
  }
});
