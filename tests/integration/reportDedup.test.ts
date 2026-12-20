import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { postReports, userReports } from "@shared/schema";

// A local multi-user test (2026-12-16) found that reporting the same post twice
// stored two reports. One open (pending) report per reporter and target; a new
// one is accepted once the earlier report has been reviewed or dismissed.
beforeEach(async () => { await resetDb(); });

describe("post reports", () => {
  it("a repeat report of the same post returns the open report instead of adding one", async () => {
    const author = await createAuthedUser();
    const reporter = await createAuthedUser();
    const post = await storage.createPost({ userId: author.id, content: "hello" } as any);
    const first = await storage.reportPost(reporter.id, post.id, ["spam"]);
    const second = await storage.reportPost(reporter.id, post.id, ["harassment"]);
    expect(second.id).toBe(first.id);
    expect(await db.select().from(postReports).where(eq(postReports.postId, post.id))).toHaveLength(1);
  });

  it("another reporter, or a report after review, is a new report", async () => {
    const author = await createAuthedUser();
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const post = await storage.createPost({ userId: author.id, content: "hello" } as any);
    const first = await storage.reportPost(a.id, post.id, ["spam"]);
    await storage.reportPost(b.id, post.id, ["spam"]);
    await db.update(postReports).set({ status: "reviewed" }).where(eq(postReports.id, first.id));
    const again = await storage.reportPost(a.id, post.id, ["spam"]);
    expect(again.id).not.toBe(first.id);
    expect(await db.select().from(postReports).where(eq(postReports.postId, post.id))).toHaveLength(3);
  });
});

describe("user reports", () => {
  it("a repeat report from the same place returns the open report", async () => {
    const target = await createAuthedUser();
    const reporter = await createAuthedUser();
    const first = await storage.reportUserDetailed(reporter.id, target.id, ["spam"], null, undefined, "profile");
    const second = await storage.reportUserDetailed(reporter.id, target.id, ["spam"], null, undefined, "profile");
    expect(second.id).toBe(first.id);
    expect(await db.select().from(userReports).where(eq(userReports.reportedUserId, target.id))).toHaveLength(1);
  });

  it("a conversation report after a profile report is kept (it carries the messages as evidence)", async () => {
    const target = await createAuthedUser();
    const reporter = await createAuthedUser();
    const profile = await storage.reportUserDetailed(reporter.id, target.id, ["spam"], null, undefined, "profile");
    const conversation = await storage.reportUserDetailed(reporter.id, target.id, ["harassment"], null, undefined, "conversation");
    expect(conversation.id).not.toBe(profile.id);
  });
});
