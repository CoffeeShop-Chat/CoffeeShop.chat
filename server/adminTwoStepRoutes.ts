import { browserRecognitionDays } from "@shared/adminSecurity";
import {recordAdminRequest} from "./adminSessionSecurity";
import type { Express, Request, Response, NextFunction } from "express";
import type { Admin } from "@shared/schema";
import { storage } from "./storage";
import { requireAdmin } from "./adminAuth";
import { csrfProtection, loginLimiter, apiLimiter } from "./security";
import { logSecurityEvent, SecurityEvent, safeDbError } from "./logger";
import {
  checkCurrentCode,
  confirmPendingSecret,
  finishSession,
  FULL_SESSION_MS,
  regenerateBackupCodes,
  startPendingSecret,
  unusedBackupCodeCount,
  useBackupCode,
} from "./adminTwoStep";

/**
 * Routes of the admin second sign-in step. Design:
 * docs/superpowers/specs/2026-12-10-admin-two-step-signin-design.md.
 *
 * /api/admin/auth/two-step/* take the half-open session that
 * POST /api/admin/auth/login creates (password only). They carry no CSRF token
 * (none can be issued before the sign-in is complete); the admin cookie is
 * SameSite=Strict, as for the login itself.
 * /api/admin/two-step/* are for a signed-in admin and need the CSRF token.
 */

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;
const WRONG_CODE = "That code didn't match.";

export function adminCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || !!process.env.HTTPS_ENABLED,
    sameSite: "strict" as const,
    maxAge,
  };
}

type PendingRequest = Request & { pending?: { admin: Admin; token: string } };

/** A session that has passed the password but not yet the second step. */
async function requirePendingAdmin(req: PendingRequest, res: Response, next: NextFunction) {
  const token = (req as any).cookies?.adminSessionToken as string | undefined;
  const result = token ? await storage.getAdminSession(token) : undefined;
  if (!token || !result) return res.status(401).json({ message: "Sign in with your password first." });
  if (result.session.secondStepAt) return res.status(409).json({ message: "You are already signed in." });
  await recordAdminRequest(result.session);
  req.pending = { admin: result.admin, token };
  next();
}

function lockedResponse(res: Response, lockedUntil: Date) {
  const minutes = Math.ceil((lockedUntil.getTime() - Date.now()) / 60000);
  return res.status(403).json({
    message: `Too many wrong codes. Sign-in is paused for ${minutes} minute(s).`,
    lockedUntil,
  });
}

/** Counts a wrong code with wrong passwords (one counter); the fifth pauses sign-in. */
async function wrongCode(req: Request, res: Response, admin: Admin) {
  await storage.incrementAdminFailedLoginAttempts(admin.id);
  const failed = (admin.failedLoginAttempts || 0) + 1;
  logSecurityEvent({
    event: SecurityEvent.AUTH_FAILURE,
    ipAddress: (req as any).hashedIp,
    additionalData: { reason: "admin_two_step_wrong_code", adminId: admin.id, failedAttempts: failed },
  });
  if (failed >= MAX_FAILED_ATTEMPTS) {
    await storage.lockAdminAccount(admin.id, LOCK_MS);
    return lockedResponse(res, new Date(Date.now() + LOCK_MS));
  }
  return res.status(401).json({ message: WRONG_CODE, attemptsRemaining: MAX_FAILED_ATTEMPTS - failed });
}

async function completeSignIn(req: Request, res: Response, admin: Admin, token: string, backup = false) {
  const name = "adminBrowser_" + admin.id;
  const full = await finishSession(token, admin.id, req.cookies?.[name], backup);
  res.cookie("adminSessionToken", full.token, adminCookieOptions(FULL_SESSION_MS));
  if (full.browser) res.cookie(name, full.browser, {
    ...adminCookieOptions(browserRecognitionDays * 86400_000),
    path: "/api/admin/auth/two-step",
  });
  logSecurityEvent({
    event: SecurityEvent.SESSION_CREATED,
    ipAddress: (req as any).hashedIp,
    additionalData: { adminId: admin.id, secondStep: true },
  });
}

function audit(req: Request, admin: Pick<Admin, "userId">, action: string, details: Record<string, unknown> = {}) {
  return storage.logAdminAction({
    adminId: admin.userId, // admin_action_logs references users
    action,
    targetType: "admin",
    targetId: admin.userId,
    details,
    ipAddress: (req as any).hashedIp,
  });
}

const publicAdmin = (admin: Admin) => ({
  id: admin.id,
  email: admin.email,
  role: admin.role,
  mustChangePassword: admin.mustChangePassword,
});

const isLocked = (admin: Admin) => !!admin.lockedUntil && admin.lockedUntil > new Date();

export function registerAdminTwoStepRoutes(app: Express) {
  // ----- During sign-in (half-open session) -----

  app.post("/api/admin/auth/two-step/verify", loginLimiter, requirePendingAdmin, async (req: PendingRequest, res) => {
    try {
      const { admin, token } = req.pending!;
      if (!admin.twoStepEnabledAt) return res.status(409).json({ message: "Set up two-step sign-in first." });
      if (isLocked(admin)) return lockedResponse(res, admin.lockedUntil!);
      const { code, backupCode } = req.body ?? {};
      let ok = false;
      let usedBackup = false;
      if (typeof backupCode === "string" && backupCode.trim()) {
        ok = await useBackupCode(admin.id, backupCode);
        usedBackup = ok;
      } else if (typeof code === "string") {
        ok = await checkCurrentCode(admin, code);
      }
      if (!ok) return wrongCode(req, res, admin);
      await completeSignIn(req, res, admin, token, usedBackup);
      const backupCodesLeft = await unusedBackupCodeCount(admin.id);
      if (usedBackup) await audit(req, admin, "two_step_backup_code_used", { backupCodesLeft });
      res.json({ message: "Signed in", admin: publicAdmin(admin), backupCodesLeft });
    } catch (error) {
      console.error("Admin two-step verify error:", safeDbError(error));
      res.status(500).json({ message: "Sign-in failed" });
    }
  });

  app.post("/api/admin/auth/two-step/setup", loginLimiter, requirePendingAdmin, async (req: PendingRequest, res) => {
    try {
      const { admin } = req.pending!;
      if (admin.twoStepEnabledAt) return res.status(409).json({ message: "Two-step sign-in is already set up." });
      res.json(await startPendingSecret(admin));
    } catch (error) {
      console.error("Admin two-step setup error:", error);
      res.status(500).json({ message: "Could not start set-up" });
    }
  });

  app.post("/api/admin/auth/two-step/setup/confirm", loginLimiter, requirePendingAdmin, async (req: PendingRequest, res) => {
    try {
      const { admin, token } = req.pending!;
      if (admin.twoStepEnabledAt) return res.status(409).json({ message: "Two-step sign-in is already set up." });
      if (isLocked(admin)) return lockedResponse(res, admin.lockedUntil!);
      const code = typeof req.body?.code === "string" ? req.body.code : "";
      const result = await confirmPendingSecret(admin, code, { withBackupCodes: true });
      if (!result.ok) return wrongCode(req, res, admin);
      await completeSignIn(req, res, admin, token);
      await audit(req, admin, "enable_two_step");
      res.json({ message: "Two-step sign-in is on", admin: publicAdmin(admin), backupCodes: result.backupCodes });
    } catch (error) {
      console.error("Admin two-step confirm error:", safeDbError(error));
      res.status(500).json({ message: "Could not finish set-up" });
    }
  });

  app.post("/api/admin/auth/two-step/cancel", apiLimiter, requirePendingAdmin, async (req: PendingRequest, res) => {
    await storage.deleteAdminSession(req.pending!.token);
    res.clearCookie("adminSessionToken", { ...adminCookieOptions(0), maxAge: undefined });
    res.json({ message: "Signed out" });
  });

  // ----- Signed in (full session + CSRF) -----

  const loadAdmin = async (req: Request) => storage.getAdminById(req.admin!.id);

  app.get("/api/admin/two-step", requireAdmin, apiLimiter, async (req, res) => {
    const admin = await loadAdmin(req);
    if (!admin) return res.status(404).json({ message: "Admin not found" });
    res.json({ enabledAt: admin.twoStepEnabledAt, backupCodesLeft: await unusedBackupCodeCount(admin.id) });
  });

  app.post("/api/admin/two-step/backup-codes", requireAdmin, csrfProtection, loginLimiter, async (req, res) => {
    try {
      const admin = await loadAdmin(req);
      if (!admin) return res.status(404).json({ message: "Admin not found" });
      if (!(await checkCurrentCode(admin, String(req.body?.code ?? "")))) return res.status(400).json({ message: WRONG_CODE });
      const backupCodes = await regenerateBackupCodes(admin.id);
      await audit(req, admin, "regenerate_backup_codes");
      res.json({ backupCodes });
    } catch (error) {
      console.error("Admin backup-code error:", error);
      res.status(500).json({ message: "Could not make new backup codes" });
    }
  });

  app.post("/api/admin/two-step/move", requireAdmin, csrfProtection, loginLimiter, async (req, res) => {
    try {
      const admin = await loadAdmin(req);
      if (!admin) return res.status(404).json({ message: "Admin not found" });
      if (!(await checkCurrentCode(admin, String(req.body?.code ?? "")))) return res.status(400).json({ message: WRONG_CODE });
      res.json(await startPendingSecret(admin));
    } catch (error) {
      console.error("Admin two-step move error:", error);
      res.status(500).json({ message: "Could not start the move" });
    }
  });

  app.post("/api/admin/two-step/move/confirm", requireAdmin, csrfProtection, loginLimiter, async (req, res) => {
    try {
      const admin = await loadAdmin(req);
      if (!admin) return res.status(404).json({ message: "Admin not found" });
      const result = await confirmPendingSecret(admin, String(req.body?.code ?? ""), { withBackupCodes: false });
      if (!result.ok) return res.status(400).json({ message: WRONG_CODE });
      await audit(req, admin, "move_two_step");
      res.json({ message: "Moved to the new app" });
    } catch (error) {
      console.error("Admin two-step move confirm error:", error);
      res.status(500).json({ message: "Could not finish the move" });
    }
  });
}
