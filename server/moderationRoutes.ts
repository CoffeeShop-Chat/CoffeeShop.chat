import { hasConflict } from "./moderationConflicts";
import {evidenceAccess} from "./staffSignals";
import {conflictMessage} from "@shared/moderationSafeguards";
import { registerStaffAlertRoutes } from "./staffAlertRoutes";
import { registerQualityReviews } from "./qualityReviews";
import { pendingAppeals } from "./banAppeals";
import { accountabilityWindows } from "@shared/accountability";
import { moderatorAccountability } from "./moderatorAccountability";
import type { Express, Request } from "express";
import { z } from "zod";
import { moderationTimeline, timelineQuery } from "./moderationTimeline";
import { changeWork, caseActivity, pendingWork } from "./caseWork";
import { deadlineFilters, caseWorkActions } from "@shared/moderation";
import { requireAdmin, requireAccess, requireRole } from "./adminAuth";
import { apiLimiter, csrfProtection } from "./security";
import { getPauses, pauseInput, setPause } from "./incident";
import { mailEnabled, lastDelivery, requestAlertCheck } from "./moderationAlerts";
import { queuePage, moderationCounts, moderationDeadlines, flagQuality } from "./moderationQueue";
import { pilotStatus, setPilot } from "./moderationPilot";
import { observationStats } from "./moderationObservation";
import { observationMode, localModelName, reviewEnabled, summarizeEvidence } from "./localReview";
import { duelObservations } from "./duelIntegrity";
import { storage } from "./storage";
import { compareContactCases, limitContact } from "./contactReview";
import { sendModerationNotice } from "./moderationNotices";

// Populated by requireAdmin before every handler.
const adminOf = (req: Request) => (req as Request & { admin: { userId: string; role:string } }).admin;

export function registerModerationRoutes(app: Express) {
  registerQualityReviews(app);
  registerStaffAlertRoutes(app);
  app.get("/api/admin/moderation/accountability", requireAdmin, requireRole("super_admin"), apiLimiter, async (req,res) => {
    res.set("Cache-Control","no-store");
    const query = z.object({days:z.enum(accountabilityWindows).default("30")}).strict().safeParse(req.query);
    if (!query.success) return res.status(400).json({message:"Choose 7, 30 or 90 days."});
    try {
      const adminId = adminOf(req).userId;
      const audit = await storage.logAdminAction({
        adminId, action:"view_moderator_accountability", targetType:"admin", targetId:adminId,
        details:{days:Number(query.data.days)},
      });
      if (!audit) return res.status(503).json({message:"Dashboard audit unavailable."});
      res.json(await moderatorAccountability(query.data.days));
    } catch {
      res.status(503).json({message:"Moderator accountability unavailable."});
    }
  });

  app.get("/api/admin/moderation", requireAccess("cases"), apiLimiter, async (req, res, next) => {
    const offset = z.coerce.number().int().min(0).max(1_000_000).safeParse(req.query.offset ?? 0);
    if (!offset.success) return res.status(400).json({ message: "Invalid offset" });
    const deadline = z.enum(deadlineFilters).default("all").safeParse(req.query.deadline);
    if (!deadline.success) return res.status(400).json({ message: "Invalid deadline filter" });
    try {
      const now = new Date();
      const adminId = adminOf(req).userId;
      const [counts, items, [oldest], pauses, delivery, quality, appeals] = await Promise.all([
        moderationCounts(new Date(now.getTime() - 86_400_000), now, adminId), queuePage(offset.data, false, deadline.data, adminId),
        queuePage(0, true, "all", adminId), getPauses(), lastDelivery(), flagQuality(), pendingAppeals(),
      ]);
      res.set("Cache-Control", "no-store").json({
        counts, items, appeals, flagQuality: quality, oldest: oldest ?? null, pauses, lastDelivery: delivery,
        mailEnabled: mailEnabled(), reviewEnabled: reviewEnabled(),
      });
    } catch (error) { next(error); }
  });

  app.get("/api/admin/moderation/deadlines", requireAccess("cases"), apiLimiter, async (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json(await moderationDeadlines());
    } catch (error) { next(error); }
  });

  app.get("/api/admin/users/:id/risk-timeline", requireAccess("investigations"), apiLimiter, async (req,res) => {
    res.set("Cache-Control","no-store");
    const id = z.string().uuid().safeParse(req.params.id);
    const query = timelineQuery.safeParse(req.query);
    if (!id.success || !query.success) return res.status(400).json({message:"Invalid timeline request."});
    try {
      if (!await storage.getUser(id.data)) return res.status(404).json({message:"Account unavailable."});
      const audit = await storage.logAdminAction({
        adminId:adminOf(req).userId, action:"view_moderation_timeline", targetType:"user", targetId:id.data,
        details:{scope:query.data.scope, earlier:!!query.data.cursor, caseId:query.data.caseId},
      });
      if (!audit) return res.status(503).json({message:"Timeline audit unavailable."});
      res.json(await moderationTimeline(id.data,query.data));
    } catch {
      res.status(503).json({message:"Timeline unavailable."});
    }
  });

  const caseParams = z.object({kind:z.enum(["user","post"]), id:z.string().uuid()});
  app.get("/api/admin/moderation/:kind/work",requireAccess("cases"),apiLimiter,async (req,res)=>{
    res.set("Cache-Control","no-store");
    const kind=caseParams.shape.kind.safeParse(req.params.kind);
    const ids=z.array(z.string().uuid()).min(1).max(20).safeParse(
      typeof req.query.ids==="string" ? req.query.ids.split(",") : []
    );
    if(!kind.success || !ids.success) return res.status(400).json({message:"Invalid case list."});
    try {
      res.json(await pendingWork(kind.data,ids.data,adminOf(req).userId));
    } catch {
      res.status(503).json({message:"Case ownership unavailable."});
    }
  });
  app.post("/api/admin/moderation/:kind/:id/work", requireAccess("cases"), csrfProtection, apiLimiter, async (req,res) => {
    res.set("Cache-Control","no-store");
    const params=caseParams.safeParse(req.params);
    const body=z.object({action:z.enum(caseWorkActions)}).strict().safeParse(req.body);
    if (!params.success || !body.success) return res.status(400).json({message:"Invalid case action."});
    try {
      const result=await changeWork(params.data.kind,params.data.id,adminOf(req).userId,body.data.action);
      if (result.error) return res.status(409).json({message:result.error});
      if (body.data.action==="escalate") requestAlertCheck();
      res.json(result);
    } catch {
      res.status(503).json({message:"Case change unavailable. Refresh to check ownership."});
    }
  });
  app.get("/api/admin/moderation/:kind/:id/activity", requireAccess("cases"), apiLimiter, async (req,res) => {
    res.set("Cache-Control","no-store");
    const params=caseParams.safeParse(req.params);
    if(!params.success) return res.status(400).json({message:"Invalid case."});
    try {
      res.json({events:await caseActivity(params.data.kind,params.data.id)});
    } catch {
      res.status(503).json({message:"Case activity unavailable."});
    }
  });

  const contactPath = "/api/admin/reports/:id/contact-review";
  app.get(contactPath, requireAccess("evidence"), apiLimiter, async (req,res) => {
    res.set("Cache-Control","no-store");
    if (!z.string().uuid().safeParse(req.params.id).success) return res.sendStatus(400);
    try {
      if(await hasConflict(adminOf(req).userId,req.params.id,true)) return res.status(403).json({message:conflictMessage});
      const result = await compareContactCases(req.params.id,adminOf(req).userId);
      if (!result) return res.status(409).json({message:"Open the current evidence on a recent contact case first."});
      res.json(result);
    } catch {
      res.status(503).json({message:"Could not compare reports."});
    }
  });
  app.post(contactPath, requireAccess("evidence"), csrfProtection, apiLimiter, async (req,res) => {
    res.set("Cache-Control","no-store");
    const pair = z.object({
      id:z.string().uuid(), otherId:z.string().uuid(), confirmedSeparateConcerns:z.literal(true),
    }).safeParse({ ...req.body, id:req.params.id });
    if (!pair.success) return res.status(400).json({message:"Confirm both exchanges after reviewing them."});
    try {
      const result = await limitContact(pair.data.id,pair.data.otherId,adminOf(req).userId);
      if (!result) return res.status(409).json({message:"Review the latest evidence in two separate, eligible conversations. A limit may already exist."});
      await sendModerationNotice(result.subject,"contact_review","");
      res.json({until:result.until});
    } catch {
      res.status(503).json({message:"Could not apply the temporary limit. Refresh the case."});
    }
  });

  app.get("/api/admin/moderation/duels", requireAdmin, requireRole("super_admin"), apiLimiter,
    async (_req, res, next) => {
      try {
        res.set("Cache-Control", "no-store").json(await duelObservations());
      } catch (error) { next(error); }
    });

  // Comparison data is never attached to a report or used in queue ordering.
  app.get("/api/admin/moderation/observations", requireAccess("cases"), apiLimiter, async (req,res,next) => {
    res.set("Cache-Control","no-store");
    const mode = observationMode();
    if (mode !== "enabled" || adminOf(req).role !== "super_admin") return res.json({mode});
    try {
      res.json({mode, stats:await observationStats(localModelName()!)});
    } catch (error) { next(error); }
  });

  app.get("/api/admin/moderation/pilot", requireAdmin, requireRole("super_admin"), apiLimiter,
    async (_req, res, next) => {
      try {
        res.set("Cache-Control","no-store").json(await pilotStatus());
      } catch (error) { next(error); }
    });

  app.put("/api/admin/moderation/pilot", requireAdmin, requireRole("super_admin"), csrfProtection, apiLimiter,
    async (req,res,next) => {
      const input = z.object({
        release:z.object({model:z.string().max(100),version:z.string().max(128)}).strict().nullable(),
      }).strict().safeParse(req.body);
      if (!input.success) return res.status(400).json({message:"Invalid pilot release"});
      try {
        if (!await setPilot(input.data.release,adminOf(req).userId,(req as any).hashedIp)) {
          return res.status(409).json({message:"Pilot configuration changed. Refresh before activating."});
        }
        res.set("Cache-Control","no-store").json({success:true});
      } catch (error) { next(error); }
    });

  app.put("/api/admin/moderation/pauses", requireAdmin, requireRole("super_admin"), csrfProtection, apiLimiter,
    async (req, res, next) => {
      const parsed = pauseInput.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid feature or pause duration" });
      try {
        await setPause(parsed.data, adminOf(req).userId, (req as any).hashedIp);
        res.json(await getPauses());
      } catch (error) { next(error); }
    });

  app.post("/api/admin/moderation/:kind/:id/summary", requireAccess("evidence"), csrfProtection, apiLimiter,
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      const { id, kind } = req.params;
      if (!reviewEnabled()) return res.status(503).json({ message: "Local review is disabled" });
      if (!z.string().uuid().safeParse(id).success || !["post", "user"].includes(kind)) {
        return res.status(400).json({ message: "Invalid report" });
      }
      try {
        const adminId = adminOf(req).userId;
        if (!(await storage.checkRateLimit(`review:${adminId}`, 5, 60_000))) {
          return res.status(429).json({ message: "Try again in a minute" });
        }
        const report = kind === "post" ? await storage.getPostReportById(id) : await storage.getReportById(id);
        if (!report || ("contextType" in report && report.contextType === "pilot") || report.status !== "pending") return res.status(404).json({ message: "No pending report" });
        if(await hasConflict(adminId,id,true))return res.status(403).json({message:conflictMessage});
        if(kind==="user" && await evidenceAccess(id,adminId))return res.status(403).json({message:"Open the evidence with a recorded purpose instead."});
        const rows = await storage.getReportEvidence(id);
        if (!rows.length) return res.status(404).json({ message: "No captured evidence" });
        const audit = await storage.logAdminAction({
          adminId, targetType: "report", targetId: id, action: "request_local_summary",
          ipAddress: (req as any).hashedIp, details: { kind, rows: Math.min(rows.length, 20) },
        });
        if (!audit) return res.status(503).json({ message: "Audit unavailable" });
        res.json(await summarizeEvidence(rows, "reportedUserId" in report ? report.reportedUserId : undefined));
      } catch {
        res.status(503).json({ message: "Local review unavailable. Review the evidence directly." });
      }
    });
}
