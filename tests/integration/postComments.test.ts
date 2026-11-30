import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { resetDb, db } from "../helpers/testDb";
import { users, posts, postComments } from "@shared/schema";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";

// Covers the denormalised posts.commentCount counter that createPostComment /
// deletePostComment maintain (so the collapsed "N replies" badge stays accurate).

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await resetDb(); });

async function seedPost() {
  const [author] = await db.insert(users).values({ username: "pc_" + randomUUID().slice(0, 8) }).returning();
  const [post] = await db.insert(posts).values({ userId: author.id, content: "counter test post" }).returning();
  return { authorId: author.id, postId: post.id };
}

async function commentCount(postId: string): Promise<number> {
  const [p] = await db.select().from(posts).where(eq(posts.id, postId));
  return p.commentCount ?? -1;
}

describe("posts.commentCount maintenance", () => {
  it("increments commentCount on each created comment", async () => {
    const { authorId, postId } = await seedPost();
    expect(await commentCount(postId)).toBe(0);

    await storage.createPostComment({ postId, userId: authorId, content: "first" });
    expect(await commentCount(postId)).toBe(1);

    await storage.createPostComment({ postId, userId: authorId, content: "second" });
    expect(await commentCount(postId)).toBe(2);
  });

  it("decrements commentCount when a comment is deleted", async () => {
    const { authorId, postId } = await seedPost();
    const c1 = await storage.createPostComment({ postId, userId: authorId, content: "a" });
    await storage.createPostComment({ postId, userId: authorId, content: "b" });
    expect(await commentCount(postId)).toBe(2);

    const ok = await storage.deletePostComment(c1.id, authorId);
    expect(ok).toBe(true);
    expect(await commentCount(postId)).toBe(1);
  });

  it("does not change the count when delete is a no-op (wrong user)", async () => {
    const { authorId, postId } = await seedPost();
    const c1 = await storage.createPostComment({ postId, userId: authorId, content: "a" });
    expect(await commentCount(postId)).toBe(1);

    const ok = await storage.deletePostComment(c1.id, randomUUID()); // not the comment owner
    expect(ok).toBe(false);
    expect(await commentCount(postId)).toBe(1);
  });

  it("floors the count at 0 instead of going negative", async () => {
    const { authorId, postId } = await seedPost();
    const c1 = await storage.createPostComment({ postId, userId: authorId, content: "a" });
    // Simulate counter drift: a comment row exists but the cached count reads 0.
    await db.update(posts).set({ commentCount: 0 }).where(eq(posts.id, postId));

    const ok = await storage.deletePostComment(c1.id, authorId);
    expect(ok).toBe(true);
    expect(await commentCount(postId)).toBe(0); // GREATEST(0 - 1, 0), not -1
  });
});
