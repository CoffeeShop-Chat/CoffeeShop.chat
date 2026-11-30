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
  const csrf = await storage.generateCsrfToken(reporter.id);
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

  it("rejects an invalid contextType", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    const res = await fileReport(reporter, reported.id, { contextType: "everything" });
    expect(res.status).toBe(400);
  });

  it("still files the report (200) when evidence capture fails", async () => {
    const reporter = await createAuthedUser();
    const reported = await createAuthedUser();
    const spy = vi.spyOn(storage, "captureReportEvidence").mockRejectedValueOnce(new Error("boom"));
    const res = await fileReport(reporter, reported.id, { contextType: "conversation" });
    expect(res.status).toBe(200);
    expect(res.body.report.id).toBeDefined();
    spy.mockRestore();
  });
});
