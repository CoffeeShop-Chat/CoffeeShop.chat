import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { posts } from "@shared/schema";
import { storage } from "../../server/storage";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { randomUUID } from "crypto";

// Block-evasion cover for GET /api/posts/:postId/comments — the route the WEB
// feed reads comments through. It applied `sanitizeUserData` but had no
// mutual-ignore filter and no post-visibility check, so an ignored user's
// comments still rendered in the feed, and any authenticated client could read
// the whole thread of a post it was blocked from seeing.
//
// Visibility must match the sibling GET /api/posts/:id exactly: hidden content
// 404s (never 403 — that confirms it exists), and ignore is enforced in BOTH
// directions.

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function seedPost(authorId: string, content = "a post with a comment thread") {
  const [post] = await db.insert(posts).values({ userId: authorId, content }).returning();
  return post;
}

describe("GET /api/posts/:postId/comments — mutual-ignore filter", () => {
  let me: TestUser;
  beforeEach(async () => { me = await createAuthedUser({ username: "ci_me" }); });

  it("returns every comment on a normal post (regression guard: the filter must not eat everything)", async () => {
    const other = await createAuthedUser({ username: "ci_other" });
    const post = await seedPost(me.id);
    await storage.createPostComment({ postId: post.id, userId: me.id, content: "mine" });
    await storage.createPostComment({ postId: post.id, userId: other.id, content: "theirs" });

    const res = await request(app).get(`/api/posts/${post.id}/comments`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.map((c: any) => c.content).sort()).toEqual(["mine", "theirs"]);
    // Response shape is unchanged — the web client consumes it as-is.
    expect(res.body[0].author.username).toBeDefined();
    expect(res.body[0].author.email).toBeUndefined();
    expect(res.body[0].author.latitude).toBeUndefined();
  });

  it("omits comments from a user I have ignored, keeping everyone else's", async () => {
    const blocked = await createAuthedUser({ username: "ci_blocked" });
    const friend = await createAuthedUser({ username: "ci_friend" });
    const post = await seedPost(me.id);

    await storage.createPostComment({ postId: post.id, userId: blocked.id, content: "from blocked" });
    await storage.createPostComment({ postId: post.id, userId: friend.id, content: "from friend" });

    await storage.ignoreUser(me.id, blocked.id);

    const res = await request(app).get(`/api/posts/${post.id}/comments`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    // The control comment MUST survive — otherwise this passes by returning nothing.
    expect(res.body.map((c: any) => c.content)).toEqual(["from friend"]);
  });

  it("omits comments from a user who has ignored me (reverse direction), keeping everyone else's", async () => {
    const blocker = await createAuthedUser({ username: "ci_blocker" });
    const friend = await createAuthedUser({ username: "ci_friend2" });
    const post = await seedPost(me.id);

    await storage.createPostComment({ postId: post.id, userId: blocker.id, content: "from blocker" });
    await storage.createPostComment({ postId: post.id, userId: friend.id, content: "from friend" });

    await storage.ignoreUser(blocker.id, me.id);

    const res = await request(app).get(`/api/posts/${post.id}/comments`).set("Cookie", cookie(me));

    expect(res.status).toBe(200);
    expect(res.body.map((c: any) => c.content)).toEqual(["from friend"]);
  });

  it("404s the thread of a post whose author has ignored me — not 403, not an empty 200", async () => {
    const blocker = await createAuthedUser({ username: "ci_post_blocker" });
    const post = await seedPost(blocker.id);
    await storage.createPostComment({ postId: post.id, userId: blocker.id, content: "hidden thread" });
    await storage.ignoreUser(blocker.id, me.id);

    const res = await request(app).get(`/api/posts/${post.id}/comments`).set("Cookie", cookie(me));

    // A 403 (or a 200 with []) would confirm the post exists. It must look absent.
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Post not found");
  });

  it("404s the thread of a post whose author I have ignored", async () => {
    const blocked = await createAuthedUser({ username: "ci_post_blocked" });
    const post = await seedPost(blocked.id);
    await storage.createPostComment({ postId: post.id, userId: blocked.id, content: "hidden thread" });
    await storage.ignoreUser(me.id, blocked.id);

    const res = await request(app).get(`/api/posts/${post.id}/comments`).set("Cookie", cookie(me));

    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Post not found");
  });

  it("404s a non-uuid postId instead of 500ing", async () => {
    // 'foo' would reach Postgres as a malformed uuid literal (22P02) and the
    // catch-all would turn that into a 500.
    const res = await request(app).get("/api/posts/foo/comments").set("Cookie", cookie(me));
    expect(res.status).toBe(404);
  });

  it("404s an unknown post id", async () => {
    const res = await request(app)
      .get(`/api/posts/${randomUUID()}/comments`)
      .set("Cookie", cookie(me));
    expect(res.status).toBe(404);
  });

  it("401s without a session", async () => {
    const post = await seedPost(me.id);
    const res = await request(app).get(`/api/posts/${post.id}/comments`);
    expect(res.status).toBe(401);
  });
});

describe("POST /api/posts/:postId/comments — same visibility gate as the read", () => {
  let me: TestUser;
  let csrf: string;

  beforeEach(async () => {
    me = await createAuthedUser({ username: "cw_me" });
    csrf = await storage.generateCsrfToken(me.id, me.sessionToken);
  });

  it("still accepts a comment on a visible post", async () => {
    const author = await createAuthedUser({ username: "cw_author" });
    const post = await seedPost(author.id);

    const res = await request(app)
      .post(`/api/posts/${post.id}/comments`)
      .set("Cookie", cookie(me))
      .set("X-CSRF-Token", csrf)
      .send({ content: "nice post" });

    expect(res.status).toBe(201);
    expect(res.body.content).toBe("nice post");
  });

  it("404s a post whose author has ignored me (was a 403, which confirmed the post existed)", async () => {
    const blocker = await createAuthedUser({ username: "cw_blocker" });
    const post = await seedPost(blocker.id);
    await storage.ignoreUser(blocker.id, me.id);

    const res = await request(app)
      .post(`/api/posts/${post.id}/comments`)
      .set("Cookie", cookie(me))
      .set("X-CSRF-Token", csrf)
      .send({ content: "let me in" });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Post not found");
  });

  it("404s a post whose author I have ignored (was unguarded — I could write into a thread I can't read)", async () => {
    const blocked = await createAuthedUser({ username: "cw_blocked" });
    const post = await seedPost(blocked.id);
    await storage.ignoreUser(me.id, blocked.id);

    const res = await request(app)
      .post(`/api/posts/${post.id}/comments`)
      .set("Cookie", cookie(me))
      .set("X-CSRF-Token", csrf)
      .send({ content: "shouting into the void" });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Post not found");
  });

  it("404s a non-uuid postId instead of 500ing", async () => {
    const res = await request(app)
      .post("/api/posts/foo/comments")
      .set("Cookie", cookie(me))
      .set("X-CSRF-Token", csrf)
      .send({ content: "hi" });

    expect(res.status).toBe(404);
  });
});
