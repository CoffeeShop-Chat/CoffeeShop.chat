import type { Express, Request, Response } from "express";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withinModeratorDeadlines } from "./inactivityPolicy";
import { admins, adminActionLogs, adminSessions } from "@shared/schema";
import { verifyChange } from "./adminAccess";
import { requireAdmin, requireRole } from "./adminAuth";
import { db } from "./db";
import { apiLimiter, csrfProtection } from "./security";
import { adminClock, liveAdminSession, liveSession } from "./sessionClock";

const path = "/api/admin/sign-in-alerts";
const superOnly = [requireAdmin, requireRole("super_admin"), apiLimiter];
const activity = z.object({ id: z.string().uuid() }).strict();
const review = z
  .object({
    confirmed: z.literal(true),
    code: z.string().regex(/^\d{6}$/),
    outcome: z.enum(["expected", "concern"]),
  })
  .strict();
const page = z
  .object({
    reviewed: z.enum(["true", "false"]).optional(),
    offset: z.coerce.number().int().min(0).max(2147483647).default(0),
  })
  .strict();

// Only the sole active super admin may review their own sign-in.
const canReview = (actor: string) => sql`(a.admin_id <> ${actor} OR NOT EXISTS
  (SELECT FROM admins other WHERE other.role='super_admin' AND other.suspended_at IS NULL AND other.id <> ${actor}))`;

export function registerAdminSecurity(app: Express) {
  app.post(
    "/api/admin/session/activity",
    requireAdmin,
    csrfProtection,
    apiLimiter,
    async (req: Request, res: Response) => {
      const input = activity.safeParse(req.body);
      if (!input.success)
        return res.status(400).json({ message: "Invalid session." });
      try {
        const actor = req.admin!;
        const session = await db.transaction(async (tx) => {
          // Lock in the same order as a suspension. Persist accepted interactions
          // beyond the lifetime of the session without counting automatic polls.
          const [staff] = await tx
            .select({ id: admins.id, role: admins.role })
            .from(admins)
            .where(
              and(
                eq(admins.id, actor.id),
                sql`${admins.suspendedAt} IS NULL`,
                withinModeratorDeadlines
              )
            )
            .for("update");
          if (!staff) return;
          const [updated] = await tx
            .update(adminSessions)
            .set({ lastInteractionAt: sql`clock_timestamp()` })
            .where(
              and(
                eq(adminSessions.id, input.data.id),
                eq(adminSessions.sessionToken, req.cookies.adminSessionToken),
                eq(adminSessions.adminId, actor.id),
                isNotNull(adminSessions.secondStepAt),
                liveAdminSession
              )
            )
            .returning();
          if (updated && staff.role === "moderator")
            await tx
              .update(admins)
              .set({ lastPanelActivityAt: updated.lastInteractionAt })
              .where(eq(admins.id, staff.id));
          return updated;
        });
        if (!session)
          return res.status(401).json({ message: "Sign in again." });
        res.json({ clock: adminClock(session) });
      } catch {
        res.status(500).json({ message: "Could not update the session." });
      }
    }
  );
  app.get(path + "/count", ...superOnly, async (_req, res) => {
    try {
      const result = await db.execute(
        sql`SELECT count(*)::int AS total FROM admin_sign_in_alerts WHERE outcome IS NULL`
      );
      res.json(result.rows[0]);
    } catch {
      res.status(500).json({ message: "Unable to count sign-in alerts." });
    }
  });
  app.get(path, ...superOnly, async (req: Request, res: Response) => {
    const input = page.safeParse(req.query);
    if (!input.success)
      return res.status(400).json({ message: "Invalid page." });
    const actor = req.admin!.id;
    const reviewed = input.data.reviewed === "true";
    try {
      const result =
        await db.execute(sql`SELECT a.id,u.username,staff.role,a.device,a.signed_in_at AS "signedInAt",
        a.session_id AS "sessionId",a.backup,a.outcome,r.username AS reviewer,a.reviewed_at AS "reviewedAt",
        a.admin_id=${actor} AS own,${canReview(actor)} AS "canReview",
        EXISTS(SELECT FROM admin_sessions s WHERE s.id=a.session_id AND ${liveSession(
          sql`s`
        )}) AS active
        FROM admin_sign_in_alerts a JOIN admins staff ON staff.id=a.admin_id JOIN users u ON u.id=staff.user_id
        LEFT JOIN users r ON r.id=a.reviewed_by
        WHERE ${reviewed ? sql`a.outcome IS NOT NULL` : sql`a.outcome IS NULL`}
        ORDER BY ${
          reviewed ? sql`a.reviewed_at` : sql`a.signed_in_at`
        } DESC,a.id DESC
        LIMIT 21 OFFSET ${input.data.offset}`);
      res.json({
        items: result.rows.slice(0, 20),
        more: result.rows.length > 20,
      });
    } catch {
      res.status(500).json({ message: "Unable to load sign-in alerts." });
    }
  });
  app.post(
    path + "/:id/review",
    ...superOnly,
    csrfProtection,
    async (req: Request, res: Response) => {
      const input = review.safeParse(req.body);
      if (!input.success || !z.string().uuid().safeParse(req.params.id).success)
        return res.status(400).json({
          message: "Choose an outcome, confirm and enter a six-digit code.",
        });
      const actor = req.admin!;
      const { code, outcome } = input.data;
      try {
        if (!(await verifyChange(actor.id, code, res))) return;
        const updated = await db.transaction(async (tx) => {
          const result = await tx.execute(sql`UPDATE admin_sign_in_alerts a
          SET outcome=${outcome},reviewed_by=${
            actor.userId
          },reviewed_at=clock_timestamp(),
            browser_hash=CASE WHEN ${outcome}='concern' THEN NULL ELSE browser_hash END
          WHERE a.id=${req.params.id} AND a.outcome IS NULL AND ${canReview(
            actor.id
          )} RETURNING a.id`);
          if (!result.rows.length) return false;
          await tx.insert(adminActionLogs).values({
            adminId: actor.userId,
            action: "review_admin_sign_in",
            targetId: req.params.id,
            targetType: "sign_in",
            details: { outcome },
          });
          return true;
        });
        if (!updated)
          return res.status(409).json({
            message: "Alert unavailable or another super admin must review it.",
          });
        res.json({ outcome });
      } catch {
        res.status(500).json({ message: "Unable to review this sign-in." });
      }
    }
  );
}
