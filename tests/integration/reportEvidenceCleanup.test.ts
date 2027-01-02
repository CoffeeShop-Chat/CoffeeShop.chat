import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { messages, userReports } from "@shared/schema";
import { storage } from "../../server/storage";
import { startReportEvidenceCleanup } from "../../server/reportEvidenceCleanup";

// The Privacy Policy promises that report evidence is deleted 90 days after the
// review. What is deleted is covered in moderationStorage.test.ts; this covers
// when. Until 2027-01-02 the only trigger was a 24-hour timer, which every
// deploy started again, so the job might never have run.

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");

async function reportWithEvidence(text: string) {
  const reporter = await createAuthedUser();
  const reported = await createAuthedUser();
  await db.insert(messages).values({ senderId: reported.id, receiverId: reporter.id, content: text });
  const report = await storage.reportUserDetailed(reporter.id, reported.id, ["Spam"], null, undefined);
  expect(await storage.captureReportEvidence(report.id, reporter.id, reported.id)).toBe(1);
  return report.id;
}

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

describe("startReportEvidenceCleanup", () => {
  it("runs at once: old evidence goes, evidence of an open report stays, no text is logged", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const old = await reportWithEvidence("old words");
    await db
      .update(userReports)
      .set({ status: "reviewed", reviewedAt: new Date(Date.now() - 91 * 24 * 3600 * 1000) })
      .where(eq(userReports.id, old));
    const open = await reportWithEvidence("open words");

    startReportEvidenceCleanup();

    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("Purged 1 expired report-evidence rows"));
    expect(await storage.getReportEvidence(old)).toHaveLength(0);
    expect(await storage.getReportEvidence(open)).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("old words");
  });

  it("is started by the server, in one place only", () => {
    expect(read("server/index.ts")).toMatch(/^\s*startReportEvidenceCleanup\(\);$/m);
    expect(read("server/routes.ts")).not.toContain("purgeExpiredReportEvidence");
  });
});
