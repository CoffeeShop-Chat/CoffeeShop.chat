import {canUse} from "./permissionQueries";
import {connected} from "./moderationConflicts";
import { queueReversal } from "./qualitySelection";
import { appealMessage, pendingAppealMessage } from "@shared/banAppeals";
import type { Express, RequestHandler, Request } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { adminActionLogs } from "@shared/schema";
import type { AppealDetail, AppealRow, MyBan } from "@shared/banAppeals";
import { db } from "./db";
import { requireAccess } from "./adminAuth";
import { apiLimiter, csrfProtection, sanitizeText } from "./security";

export const bannedResponse = {
  code: "ACCOUNT_BANNED",
  banned: true,
  message:
    "Your account has been banned. Check your account status for review options.",
};
const version = sql`b.id::text||'/'||to_char(b.banned_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const live = sql`b.is_active AND (b.expires_at IS NULL OR b.expires_at>clock_timestamp() AT TIME ZONE 'UTC')`;
const current = sql`a.ban_id=b.id AND a.banned_at=b.banned_at`;
const pending = sql`FROM ban_appeals a JOIN banned_users b ON ${current} JOIN users u ON u.id=b.user_id
 WHERE a.status='pending' AND b.appeal_policy='standard' AND ${live}`;
const summary = sql`a.id,u.username,to_char(a.submitted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "submittedAt",
 to_char(b.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt"`;
type Staff = { userId: string; role: string };
const staff = (req: Request) => (req as Request & { admin: Staff }).admin;
const subject = (req: Request) =>
  (req as Request & { user: { id: string } }).user.id;

// The original moderator cannot decide their own appeal while a different
// reviewer exists. A sole super admin must explicitly record the exception.
const reviewMode = (admin: Staff) => sql`CASE
  WHEN ${connected(admin.userId,sql`b.user_id`)} THEN 'blocked'
  WHEN b.banned_by<>${admin.userId} THEN 'independent'
  WHEN ${admin.role}='super_admin' AND NOT EXISTS(SELECT FROM admins WHERE ${canUse(sql`admins`,"investigations","bans")} AND user_id<>${admin.userId}) THEN 'solo'
  ELSE 'blocked' END`;
const decision = z
  .object({
    outcome: z.enum(["lifted", "upheld"]),
    confirmReview: z.literal(true),
    solo: z.boolean().default(false),
  })
  .strict();
async function decide(
  id: string,
  admin: Staff,
  input: z.infer<typeof decision>
) {
  return db.transaction(async (tx) => {
    const {
      rows: [row],
    } = await tx.execute<{ userId: string; review: string }>(sql`
      SELECT b.user_id AS "userId",${reviewMode(
        admin
      )} AS review ${pending} AND a.id=${id}
      AND EXISTS (SELECT FROM admin_action_logs WHERE action='view_ban_appeal' AND admin_id=${
        admin.userId
      }
        AND target_type='appeal' AND target_id=a.id)
      FOR UPDATE OF b,a`);
    if (
      !row ||
      row.review === "blocked" ||
      (row.review === "solo" && !input.solo)
    )
      return false;
    if (input.outcome === "lifted") {
      await queueReversal(tx,row.userId,admin.userId,id);
      await tx.execute(
        sql`UPDATE banned_users SET is_active=false WHERE user_id=${row.userId}`
      );
      await tx
        .insert(adminActionLogs)
        .values({
          adminId: admin.userId,
          action: "unban_user",
          targetType: "user",
          targetId: row.userId,
          details: { appealId: id },
        });
    }
    await tx.execute(sql`UPDATE ban_appeals SET status=${input.outcome}, decided_at=now(),
      decided_by=${admin.userId},statement=NULL WHERE id=${id}`);
    await tx
      .insert(adminActionLogs)
      .values({
        adminId: admin.userId,
        action: "decide_ban_appeal",
        targetType: "appeal",
        targetId: id,
        details: { outcome: input.outcome, review: row.review },
      });
    return true;
  });
}

// A manual unban, expiry or replacement closes the appeal too. The original
// text is needed only while an appeal is actionable.
export async function closeInactiveAppeals() {
  await db.execute(sql`UPDATE ban_appeals a SET status='closed',statement=NULL,decided_at=now()
    WHERE a.status='pending' AND NOT EXISTS(SELECT FROM banned_users b WHERE ${current} AND ${live} AND b.appeal_policy='standard')`);
}

export async function pendingAppeals() {
  const {
    rows: [row],
  } = await db.execute<{ total: number }>(
    sql`SELECT count(*)::int AS total ${pending}`
  );
  return row.total;
}

export function registerBanAppeals(app: Express, session: RequestHandler) {
  const path = "/api/ban-appeal";
  const adminPath = "/api/admin/ban-appeals";
  app.use([path, adminPath], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get(path, session, apiLimiter, async (req, res) => {
    try {
      const { rows } = await db.execute<MyBan>(sql`
        SELECT b.appeal_policy AS policy, ${version} AS version,
        to_char(b.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt",coalesce(a.status,'available') AS status
        FROM banned_users b LEFT JOIN ban_appeals a ON ${current}
        WHERE b.user_id=${subject(req)} AND ${live}`);
      res.json({
        ban: rows[0] ? { ...rows[0], message: appealMessage(rows[0]) } : null,
      });
    } catch {
      res.status(503).json({ message: "Account status unavailable." });
    }
  });
  app.post(path, session, csrfProtection, apiLimiter, async (req, res) => {
    const input = z
      .object({
        version: z.string().min(1).max(80),
        statement: z.string().trim().min(10).max(1000),
      })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      return res.status(400).json({ message: "Enter 10 to 1,000 characters." });
    const statement = sanitizeText(input.data.statement, 1000).trim();
    if (statement.length < 10)
      return res
        .status(400)
        .json({ message: "Please explain why the ban should be reviewed." });
    try {
      const { rows } = await db.execute(sql`
        INSERT INTO ban_appeals(ban_id,banned_at,original_moderator_id,statement)
        SELECT b.id,b.banned_at,b.banned_by,${statement} FROM banned_users b
        WHERE b.user_id=${subject(
          req
        )} AND ${live} AND b.appeal_policy='standard'
          AND ${version}=${input.data.version} FOR UPDATE
        ON CONFLICT (ban_id,banned_at) DO NOTHING RETURNING id`);
      if (!rows.length)
        return res
          .status(409)
          .json({
            message:
              "This ban is not available for a new appeal. Check status.",
          });
      res
        .status(201)
        .json({ status: "pending", message: pendingAppealMessage });
    } catch {
      res.status(503).json({ message: "Could not submit your appeal." });
    }
  });
  app.get(adminPath, requireAccess("bans"), apiLimiter, async (req, res) => {
    const offset = z.coerce
      .number()
      .int()
      .min(0)
      .max(1000000)
      .safeParse(req.query.offset ?? 0);
    if (!offset.success) return res.sendStatus(400);
    try {
      const { rows } = await db.execute<AppealRow>(
        sql`SELECT ${summary} ${pending} ORDER BY a.submitted_at,a.id LIMIT 21 OFFSET ${offset.data}`
      );
      res.json({ items: rows.slice(0, 20), more: rows.length > 20 });
    } catch {
      res.status(503).json({ message: "Appeal queue unavailable." });
    }
  });
  app.get(adminPath + "/:id", requireAccess("bans"), apiLimiter, async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.sendStatus(400);
    try {
      const admin = staff(req);
      const detail = await db.transaction(async (tx) => {
        const {
          rows: [row],
        } =
          await tx.execute<AppealDetail>(sql`SELECT ${summary},b.user_id AS "userId",
          a.statement,b.reason,to_char(b.banned_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "bannedAt",
          ${reviewMode(admin)} AS review ${pending} AND a.id=${id.data} AND NOT ${connected(admin.userId,sql`b.user_id`)}`);
        if (row)
          await tx
            .insert(adminActionLogs)
            .values({
              adminId: admin.userId,
              action: "view_ban_appeal",
              targetType: "appeal",
              targetId: id.data,
              details: {},
            });
        return row;
      });
      if (!detail) return res.sendStatus(404);
      res.json(detail);
    } catch {
      res.status(503).json({ message: "Appeal unavailable." });
    }
  });
  app.post(
    adminPath + "/:id/decision",
    requireAccess("bans"),
    csrfProtection,
    apiLimiter,
    async (req, res) => {
      const id = z.string().uuid().safeParse(req.params.id);
      const input = decision.safeParse(req.body);
      if (!id.success || !input.success) return res.sendStatus(400);
      try {
        if (!(await decide(id.data, staff(req), input.data)))
          return res
            .status(409)
            .json({ message: "Appeal or reviewer changed. Reopen the case." });
        res.json({ outcome: input.data.outcome });
      } catch {
        res.status(503).json({ message: "Could not save the decision." });
      }
    }
  );
}
