import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq, sql } from "drizzle-orm";
import { postReports, reportEvidence } from "@shared/schema";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { preservePostReports } from "../../server/migrations/preservePostReports";
import { db, resetDb } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { seedAdminSession } from "../helpers/admin";

let app: Express;
beforeAll(async () => {
  ({ app } = await createApp());
  await resetDb();
  await preservePostReports();
});
beforeEach(resetDb);

async function setup() {
  const author = await createAuthedUser();
  const reporter = await createAuthedUser();
  const post = await storage.createPost({ userId: author.id, content: "original post" } as any);
  return { author, reporter, post };
}

describe("post evidence", () => {
  it("keeps one snapshot during concurrent reports, surviving post and author deletion", async () => {
    const { author, reporter, post } = await setup();
    const [a, b] = await Promise.all(["spam", "threat"].map(reason =>
      storage.reportPost(reporter.id, post.id, [reason], reason)));
    expect(a.id).toBe(b.id);
    await storage.deletePost(post.id, author.id);
    const [pending] = await storage.getAllPostReports("pending");
    expect(pending.reasons.sort()).toEqual(["spam", "threat"]);
    expect(pending.customReason).toContain("threat");
    expect(pending.post).toMatchObject({ deleted: true, content: "original post", author: { username: author.username } });
    await storage.deleteUserCompletely(author.id);
    expect((await storage.getAllPostReports("pending"))[0].post.author.username).toBe("Deleted account");
    expect(await storage.getReportEvidence(a.id)).toHaveLength(1);
    await db.update(reportEvidence).set({ capturedAt: new Date(0) });
    expect(await storage.purgeExpiredReportEvidence()).toBe(0);
    await db.update(postReports).set({ status: "reviewed", reviewedAt: new Date(0) }).where(eq(postReports.id, a.id));
    expect(await storage.purgeExpiredReportEvidence()).toBe(1);
    expect((await storage.getAllPostReports("reviewed"))[0].post.content).toBeNull();
  });

  it("audits live post evidence without logging its text and withholds it if the audit fails", async () => {
    const { reporter, post } = await setup();
    const report = await storage.reportPost(reporter.id, post.id, ["spam"]);
    const { admin, adminCookie } = await seedAdminSession();
    const page = () => request(app).get("/api/admin/post-reports?status=pending")
      .set("Cookie", adminCookie);
    const response = await page().expect(200);
    expect(response.body[0].post.content).toBe(post.content);
    const audit = await storage.getAdminActions(admin.userId);
    const view = audit.find(row => row.action === "review_post_report" && row.targetId === report.id);
    expect(view?.details).toEqual({ viewedEvidence: true, reportIds: [report.id] });

    const unavailable = vi.spyOn(storage, "logAdminAction").mockResolvedValueOnce(null);
    try {
      const blocked = await page().expect(503);
      expect(blocked.text).not.toContain(post.content);
    } finally {
      unavailable.mockRestore();
    }
  });

  it("keeps the moderator's decision and text when deleting through the admin queue", async () => {
    const { reporter, post } = await setup();
    const report = await storage.reportPost(reporter.id, post.id, ["spam"]);
    const { admin, adminCookie } = await seedAdminSession();
    await request(app).patch(`/api/admin/post-reports/${report.id}/action`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", await storage.generateCsrfToken(admin.userId))
      .send({ action: "delete_post", adminNotes: "verified" }).expect(200);
    const response = await request(app).get("/api/admin/post-reports?status=reviewed")
      .set("Cookie", adminCookie).expect(200);
    expect(response.body).toHaveLength(1);
    const audit = await storage.getAdminActions(admin.userId);
    expect(audit.some(row => (row.details as any)?.viewedEvidence === true)).toBe(true);
    expect(response.body[0]).toMatchObject({
      id: report.id, adminNotes: "verified", reviewedBy: admin.userId,
      post: { deleted: true, content: post.content },
    });
  });

  it("lets an admin close a deleted-post incident as reviewed without dismissing it", async () => {
    const { reporter, post } = await setup();
    const report = await storage.reportPost(reporter.id, post.id, ["spam"]);
    await storage.deletePost(post.id);
    const { admin, adminCookie } = await seedAdminSession();
    await request(app).patch(`/api/admin/post-reports/${report.id}/action`)
      .set("Cookie", adminCookie).set("X-CSRF-Token", await storage.generateCsrfToken(admin.userId))
      .send({ action: "review", adminNotes: "Confirmed before removal" }).expect(200);
    expect(await storage.getPostReportById(report.id)).toMatchObject({ status: "reviewed", reviewedBy: admin.userId });
    expect(await storage.getReportEvidence(report.id)).toHaveLength(1);
  });

  it("backfills legacy rows and removes the cascading FK only once", async () => {
    const { reporter, post } = await setup();
    await db.execute(sql`ALTER TABLE post_reports ADD CONSTRAINT legacy_post_fk
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE`);
    try {
      const [legacy] = await db.insert(postReports).values({ reporterId: reporter.id, postId: post.id }).returning();
      await preservePostReports();
      await preservePostReports();
      expect(await storage.getReportEvidence(legacy.id)).toHaveLength(1);
      await storage.deletePost(post.id);
      expect(await storage.getPostReportById(legacy.id)).toBeTruthy();
    } finally {
      await db.execute(sql`ALTER TABLE post_reports DROP CONSTRAINT IF EXISTS legacy_post_fk`);
    }
  });
});
