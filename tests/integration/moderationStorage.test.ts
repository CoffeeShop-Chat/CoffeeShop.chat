import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";
import { messages, userReports } from "@shared/schema";
import { eq, sql } from "drizzle-orm";

beforeAll(async () => { await createApp(); });
beforeEach(async () => { await resetDb(); });

async function seedConversation(a: string, b: string, count: number) {
  for (let i = 0; i < count; i++) {
    // Explicit times keep the boundary deterministic on a fast database.
    await db.insert(messages).values({ senderId: i % 2 === 0 ? a : b, receiverId: i % 2 === 0 ? b : a,
      content: `msg ${i}`, createdAt: new Date(1700000000000 + i) });
  }
}

describe("report evidence", () => {
  it("captures at most 20 most-recent messages, both directions, no audioData", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await seedConversation(reporter.id, reported.id, 25);
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Harassment"], null, undefined);
    const captured = await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    expect(captured).toBe(20);
    const rows = await storage.getReportEvidence(report.id);
    expect(rows).toHaveLength(20);
    expect(rows[0].content).toBe("msg 5"); // oldest of the last 20 of 25
    expect(rows[19].content).toBe("msg 24");
    expect(rows.every(r => !("audioData" in r))).toBe(true);
    expect(await storage.captureReportEvidence(report.id, reporter.id, reported.id)).toBe(0);
    expect(await storage.getReportEvidence(report.id)).toHaveLength(20);
  });

  it("purges evidence only for terminal reports older than the window", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await seedConversation(reporter.id, reported.id, 3);
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Spam"], null, undefined);
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    // Terminal + reviewedAt 100 days ago
    await db.update(userReports)
      .set({ status: "dismissed", reviewedAt: new Date(Date.now() - 100 * 24 * 3600 * 1000) })
      .where(eq(userReports.id, report.id));
    const purged = await storage.purgeExpiredReportEvidence(90);
    expect(purged).toBe(3);
    expect(await storage.getReportEvidence(report.id)).toHaveLength(0);
  });

  it("does NOT purge evidence of pending reports", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await seedConversation(reporter.id, reported.id, 2);
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Spam"], null, undefined);
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    expect(await storage.purgeExpiredReportEvidence(90)).toBe(0);
    expect(await storage.getReportEvidence(report.id)).toHaveLength(2);
  });
});

describe("evidence survives account deletion", () => {
  it("keeps the snapshot when the REPORTED user deletes their account", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "abusive msg" });
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Harassment"], null, undefined, "conversation");
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    await storage.deleteUserCompletely(reported.id);
    const evidence = await storage.getReportEvidence(report.id);
    expect(evidence).toHaveLength(1);
    expect(evidence[0].content).toBe("abusive msg");
  });

  it("orphaned evidence is purged by capturedAt after the window", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "old" });
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Spam"], null, undefined, "conversation");
    await storage.captureReportEvidence(report.id, reporter.id, reported.id);
    await storage.deleteUserCompletely(reported.id); // orphans the evidence
    await db.execute(sql`UPDATE report_evidence SET captured_at = ${new Date(Date.now() - 100 * 24 * 3600 * 1000)} WHERE report_id = ${report.id}`);
    expect(await storage.purgeExpiredReportEvidence(90)).toBe(1);
  });
});

describe("moderation actions & restriction", () => {
  it("getActiveRestriction returns an unexpired restrict and ignores expired ones", async () => {
    const u = await createAuthedUser();
    await storage.createModerationAction({ userId: u.id, action: "restrict", reason: "test", source: "admin", expiresAt: new Date(Date.now() + 3600_000), createdBy: null, reportId: null });
    expect((await storage.getActiveRestriction(u.id))?.action).toBe("restrict");
  });

  it("expired restriction is inactive (lazy expiry)", async () => {
    const u = await createAuthedUser();
    await storage.createModerationAction({ userId: u.id, action: "restrict", reason: "test", source: "admin", expiresAt: new Date(Date.now() - 1000), createdBy: null, reportId: null });
    expect(await storage.getActiveRestriction(u.id)).toBeUndefined();
  });

  it("warn actions never restrict; history is desc", async () => {
    const u = await createAuthedUser();
    await storage.createModerationAction({ userId: u.id, action: "warn", reason: "w1", source: "admin", expiresAt: null, createdBy: null, reportId: null });
    expect(await storage.getActiveRestriction(u.id)).toBeUndefined();
    expect((await storage.getModerationHistory(u.id))[0].reason).toBe("w1");
  });

  it("hasEverMessaged is directional", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.createMessage({ senderId: a.id, receiverId: b.id, content: "hi" });
    expect(await storage.hasEverMessaged(a.id, b.id)).toBe(true);
    expect(await storage.hasEverMessaged(b.id, a.id)).toBe(false);
  });
});

describe("moderation actions survive related-account deletion", () => {
  it("REPORTER account erasure succeeds even when an action references their report (reportId nulls)", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Harassment"], null, undefined, "profile");
    const action = await storage.createModerationAction({
      userId: reported.id, action: "warn", reason: "test", source: "admin",
      reportId: report.id, expiresAt: null, createdBy: null,
    });
    await storage.deleteUserCompletely(reporter.id); // was: FK violation → rollback
    const history = await storage.getModerationHistory(reported.id);
    expect(history.find((a) => a.id === action.id)?.reportId).toBeNull();
  });

  it("acting ADMIN's user account erasure succeeds (createdBy nulls)", async () => {
    const adminUser = await createAuthedUser();
    const target = await createAuthedUser();
    const action = await storage.createModerationAction({
      userId: target.id, action: "warn", reason: "test", source: "admin",
      reportId: null, expiresAt: null, createdBy: adminUser.id,
    });
    await storage.deleteUserCompletely(adminUser.id);
    const history = await storage.getModerationHistory(target.id);
    expect(history.find((a) => a.id === action.id)?.createdBy).toBeNull();
  });
});
