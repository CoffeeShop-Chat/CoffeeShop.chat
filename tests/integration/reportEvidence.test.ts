import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function fileReport(reporter: any, reportedUserId: string, body: object) {
  const csrf = await storage.generateCsrfToken(reporter.id, reporter.sessionToken);
  return request(app)
    .post("/api/users/report")
    .set("Cookie", cookie(reporter))
    .set("X-CSRF-Token", csrf)
    .send({ reportedUserId, reasons: ["Harassment"], ...body });
}

describe("conversation report evidence", () => {
  it("captures evidence for contextType=conversation", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "offending" });
    const res = await fileReport(reporter, reported.id, { contextType: "conversation" });
    expect(res.status).toBe(200);
    const evidence = await storage.getReportEvidence(res.body.report.id);
    expect(evidence).toHaveLength(1);
    expect(evidence[0].content).toBe("offending");
    expect(res.body.report.contextType).toBe("conversation");
  });

  it("captures NO evidence for default profile reports", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "hi" });
    const res = await fileReport(reporter, reported.id, {});
    expect(res.status).toBe(200);
    expect(await storage.getReportEvidence(res.body.report.id)).toHaveLength(0);
    expect(res.body.report.contextType).toBe("profile");
  });

  it("a repeat adds new messages and reasons without duplicating the original snapshot", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "offending" });
    const first = await fileReport(reporter, reported.id, { contextType: "conversation" });
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "more" });
    const second = await fileReport(reporter, reported.id, {
      contextType: "conversation", reasons: ["Threats"], customReason: "They continued",
    });
    expect(second.status).toBe(200);
    expect(second.body.success).toBe(true);
    expect(second.body.report.id).toBe(first.body.report.id);
    expect(second.body.report.reasons).toEqual(["Harassment", "Threats"]);
    expect(second.body.report.customReason).toBe("They continued");
    await fileReport(reporter, reported.id, { contextType: "conversation" });
    const evidence = await storage.getReportEvidence(first.body.report.id);
    expect(evidence.map(row => row.content)).toEqual(["offending", "more"]);
  });

  it("consolidates concurrent reports, blocks and evidence", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.createMessage({ senderId: b.id, receiverId: a.id, content: "one" });
    const open = await Promise.all(["spam", "threats"].map(reason =>
      storage.reportUserDetailed(a.id, b.id, [reason], null, undefined, "conversation", true)));
    expect(open[0].id).toBe(open[1].id);
    const capture = () => storage.captureReportEvidence(open[0].id, a.id, b.id);
    expect((await Promise.all([capture(), capture()])).sort()).toEqual([0, 1]);
    expect(await storage.getReportedUsers(a.id)).toEqual([b.id]);
    expect(await storage.getIgnoredUsers(a.id)).toEqual([b.id]);
  });

  it("rejects an invalid contextType", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    const res = await fileReport(reporter, reported.id, { contextType: "everything" });
    expect(res.status).toBe(400);
  });

  it("still files the report (200) when evidence capture fails", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    await storage.createMessage({ senderId: reported.id, receiverId: reporter.id, content: "recovered" });
    const spy = vi.spyOn(storage, "captureReportEvidence").mockRejectedValueOnce(new Error("boom"));
    const res = await fileReport(reporter, reported.id, { contextType: "conversation" });
    expect(res.status).toBe(200);
    expect(res.body.report.id).toBeDefined();
    spy.mockRestore();
    const retry = await fileReport(reporter, reported.id, { contextType: "conversation" });
    expect(retry.body.report.id).toBe(res.body.report.id);
    expect(await storage.getReportEvidence(res.body.report.id)).toHaveLength(1);
  });
});

describe("explicit personal block", () => {
  it("defaults to reporting only and applies an opt-in block even on a repeat", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.createFriendRequest(a.id, b.id);
    const first = await fileReport(a, b.id, {});
    expect(first.body.blockApplied).toBe(false);
    expect(await storage.isUserIgnored(a.id, b.id)).toBe(false);
    expect(await storage.getFriendshipBetween(a.id, b.id)).toBeDefined();
    const again = await fileReport(a, b.id, { blockUser: true });
    expect(again.body.blockApplied).toBe(true);
    expect(again.body.report.id).toBe(first.body.report.id);
    expect(await storage.isUserIgnored(a.id, b.id)).toBe(true);
    expect(await storage.getFriendshipBetween(a.id, b.id)).toBeUndefined();
    const dm = await request(app).post("/api/messages").set("Cookie", cookie(b))
      .set("X-CSRF-Token", await storage.generateCsrfToken(b.id, b.sessionToken))
      .send({ receiverId: a.id, content: "hello" });
    expect(dm.status).toBe(403);
    expect(await storage.getConversation(a.id, b.id)).toHaveLength(0);
  });

  it("rejects non-boolean consent before filing or blocking", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    expect((await fileReport(a, b.id, { blockUser: "false" })).status).toBe(400);
    expect(await storage.isUserIgnored(a.id, b.id)).toBe(false);
    expect(await storage.getReportedUsers(a.id)).toHaveLength(0);
  });
});
