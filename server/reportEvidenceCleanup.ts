import { describeDbError } from "./pgErrors";
import { storage } from "./storage";

/**
 * Delete report evidence 90 days after the review (Privacy Policy, Section 6).
 * Runs at startup too: a timer alone starts again at every deploy.
 */
export function startReportEvidenceCleanup(): void {
  const run = async () => {
    try {
      const purged = await storage.purgeExpiredReportEvidence(90);
      if (purged > 0) console.log(`Purged ${purged} expired report-evidence rows`);
    } catch (error) {
      console.error("Report evidence purge error:", describeDbError(error));
    }
  };
  void run();
  setInterval(run, 3_600_000).unref();
}
