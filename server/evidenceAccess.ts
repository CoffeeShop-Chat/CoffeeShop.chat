import type { Express, Request, Response } from "express";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { adminActionLogs, reportEvidence } from "@shared/schema";
import {
  conflictMessage,
  evidencePurposes,
  evidenceRequired,
} from "@shared/moderationSafeguards";
import { db } from "./db";
import { apiLimiter, csrfProtection } from "./security";
import { requireAccess } from "./adminAuth";
import { hasConflict } from "./moderationConflicts";
import { evidenceAccess } from "./staffSignals";

const requestReason = z
  .object({
    purpose: z.nativeEnum(
      Object.fromEntries(Object.keys(evidencePurposes).map((key) => [key, key]))
    ),
  })
  .strict();
export function registerEvidence(app: Express) {
  const path = "/api/admin/reports/:id/evidence";
  async function open(req: Request, res: Response) {
    res.set("Cache-Control", "no-store");
    const id = req.params.id,
      adminId = req.admin!.userId;
    if (!z.string().uuid().safeParse(id).success) return res.sendStatus(400);
    const purpose =
      req.method === "POST" ? requestReason.safeParse(req.body) : undefined;
    if (purpose && !purpose.success)
      return res.status(400).json({ message: evidenceRequired });
    try {
      const result = await db.transaction(async (tx) => {
        // Claim changes and decisions also lock this report. No transcript is
        // read until the current moderator and access purpose have been checked.
        const report = await tx.execute(
          sql`SELECT id FROM user_reports WHERE id=${id} FOR SHARE`
        );
        if (await hasConflict(adminId, id, true, tx))
          return { message: conflictMessage };
        // Evidence outlives its source report. It has no current assignment.
        const access = report.rows.length
          ? await evidenceAccess(id, adminId, tx)
          : (
              await tx.execute(
                sql`SELECT 1 FROM report_evidence WHERE report_id=${id} LIMIT 1`
              )
            ).rows.length
          ? "retained"
          : undefined;
        if (access && !purpose) return { message: evidenceRequired };
        const evidence = await tx
          .select()
          .from(reportEvidence)
          .where(eq(reportEvidence.reportId, id))
          .orderBy(reportEvidence.messageCreatedAt, reportEvidence.messageId);
        await tx.insert(adminActionLogs).values({
          adminId,
          action: "review_report",
          targetType: "report",
          targetId: id,
          details: {
            viewedEvidence: true,
            rows: evidence.length,
            access: evidence.length ? access : undefined,
            purpose: purpose?.data.purpose,
          },
          ipAddress: (req as any).hashedIp,
        });
        return { evidence };
      });
      if (result.message) return res.status(403).json(result);
      res.json(result);
    } catch {
      res
        .status(503)
        .json({ message: "Cannot safely open evidence right now." });
    }
  }
  app.get(path, requireAccess("evidence"), apiLimiter, open);
  app.post(path, requireAccess("evidence"), csrfProtection, apiLimiter, open);
}
