import { recordBlock } from "./lockdownIncidents";
import { registerAdminLockdown, currentLockdown } from "./adminLockdown";
import { registerSecurityAudit } from "./securityAudit";
import {adminClock} from "./sessionClock";
import {registerAdminSecurity} from "./adminSecurity";
import {beginAdminSession} from "./adminSessionSecurity";
import {registerAdminAccess} from "./adminAccess";
import {effectivePermissions} from "@shared/adminPermissions";
import {registerApprovals} from "./moderationApprovals";
import { registerEvidence } from "./evidenceAccess";
import { hasConflict } from "./moderationConflicts";
import {conflictMessage} from "@shared/moderationSafeguards";
import { appealPolicies } from "@shared/banAppeals";
import type { Express, Request } from 'express';
import { withCaseWork } from "./caseWork";
import { resolveReport } from "./reportResolution";
import { withGuidance } from "./enforcementGuidance";
import { storage } from './storage';
import { observationInput, recordObservation } from "./moderationObservation";
import { pilotDecision, resolvePilot } from "./pilotResolution";
import { requestAlertCheck } from "./moderationAlerts";
import { resolveSafetyHold } from "./safetyResolution";
import { requestAgeCheck, refreshAgeCheck, reportsWithAgeStatus } from "./ageVerification";
import { reportsWithEvasionStatus } from "./banEvasion";
import { flagAssessments, isAgeConcern, isHoldCase, isEvasionCase } from "@shared/moderation";
import { registerModerationRoutes } from "./moderationRoutes";
import { requireAdmin, requireAccess } from './adminAuth';
import { apiLimiter, loginLimiter, sanitizeText, csrfProtection, passwordResetLimiter } from './security';
import { logSecurityEvent, SecurityEvent, safeDbError } from './logger';
import { hashPassword, verifyPassword, validatePasswordStrength, validateEmail, DUMMY_PASSWORD_HASH } from './passwordUtils';
import { sendPasswordResetEmail, sendInviteCodeEmail, isEmailConfigured, maskEmail } from './emailService';
import { adminPanelPath } from './adminPanelPath';
import { sendModerationNotice } from './moderationNotices';
import { notifyPostRemoved } from './postRemovalEmail';
// Runtime-only import from routes.ts — disconnectUser is a hoisted function
// declaration, so this doesn't create a load-order issue despite routes.ts
// also importing registerAdminRoutes from this module.
import { closeForReview, disconnectUser, endLiveSessions } from './routes';
import {
  listInviteRequests,
  approveInviteRequest,
  denyInviteRequest,
  deleteInviteRequest,
  markInviteEmailSent,
  type InviteRequestStatus,
} from './inviteRequests';
import { formatCode } from './inviteCodes';
import { getJoinPolicy, setJoinPolicy } from './joinPolicy';
import { getServerIdentity, setServerIdentity } from './serverInfo';
import { getSupportQuestionCounts } from './supportCounts';
import { describeDbError } from './pgErrors';
import type { AdminAction } from '@shared/schema';
import {
  insertTriviaQuestionSchema,
  updateTriviaQuestionSchema,
  bulkTriviaQuestionsSchema,
  triviaQuestionFiltersSchema,
} from '@shared/schema';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import { registerAdminTwoStepRoutes, adminCookieOptions } from './adminTwoStepRoutes';
import { twoStepKey, PENDING_SESSION_MS } from './adminTwoStep';

// `users.id` / `ip_bans.id` are uuid columns; anything else cannot name a row
// (and would 500 as a malformed uuid literal).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Register admin-only API routes
 * All routes require admin authentication via requireAdmin middleware
 * CSRF protection is applied to all mutating operations (POST, PATCH, DELETE)
 */
export function registerAdminRoutes(app: Express, authenticateSession: any) {
  // ========== ADMIN AUTHENTICATION ROUTES ==========

  // The second sign-in step (required for every admin): server/adminTwoStepRoutes.ts.
  app.use("/api/admin", (_req,res,next)=>{ res.set("Cache-Control","no-store"); next(); });
  registerAdminTwoStepRoutes(app);
  registerAdminAccess(app);
  registerAdminLockdown(app);
  registerAdminSecurity(app);
  registerSecurityAudit(app);

  // Admin login - NO authenticateSession middleware (this creates the session)
  app.post('/api/admin/auth/login', loginLimiter, async (req, res) => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
      }

      // Every admin needs the second step, and its secrets need the server key.
      // Without a valid key (production), admin sign-in is off: fail closed.
      if (!twoStepKey().key) {
        console.error('Admin sign-in refused: ADMIN_TWO_STEP_KEY is not set or not valid.');
        return res.status(503).json({ message: 'Admin sign-in is not available on this server right now.' });
      }

      // Get admin by email
      const admin = await storage.getAdminByEmail(email.toLowerCase().trim());

      if (!admin || admin.suspendedAt) {
        // Run a bcrypt compare against a dummy hash so response timing doesn't
        // reveal whether the email belongs to an admin (enumeration oracle). (audit B7)
        await verifyPassword(password, DUMMY_PASSWORD_HASH);
        // Log failed login attempt
        logSecurityEvent({
          event: SecurityEvent.AUTH_FAILURE,
          ipAddress: (req as any).hashedIp,
          additionalData: { reason: 'admin_login_invalid_email', email: maskEmail(email) }
        });
        return res.status(401).json({ message: 'Invalid email or password' });
      }

      // Check if account is locked
      if (admin.lockedUntil && admin.lockedUntil > new Date()) {
        const remainingMs = admin.lockedUntil.getTime() - Date.now();
        const remainingMinutes = Math.ceil(remainingMs / 60000);

        logSecurityEvent({
          event: SecurityEvent.AUTH_FAILURE,
          ipAddress: (req as any).hashedIp,
          additionalData: { reason: 'admin_account_locked', adminId: admin.id }
        });

        return res.status(403).json({
          message: `Account locked due to too many failed login attempts. Try again in ${remainingMinutes} minute(s).`,
          lockedUntil: admin.lockedUntil
        });
      }

      // Verify password
      const isValid = await verifyPassword(password, admin.passwordHash);

      if (!isValid) {
        // Increment failed login attempts
        await storage.incrementAdminFailedLoginAttempts(admin.id);

        const newFailedAttempts = (admin.failedLoginAttempts || 0) + 1;

        // Lock account after 5 failed attempts
        if (newFailedAttempts >= 5) {
          const lockDuration = 15 * 60 * 1000; // 15 minutes
          await storage.lockAdminAccount(admin.id, lockDuration);

          logSecurityEvent({
            event: SecurityEvent.AUTH_FAILURE,
            ipAddress: (req as any).hashedIp,
            additionalData: { reason: 'admin_account_locked_after_failed_attempts', adminId: admin.id }
          });

          return res.status(403).json({
            message: 'Too many failed login attempts. Account locked for 15 minutes.',
            lockedUntil: new Date(Date.now() + lockDuration)
          });
        }

        logSecurityEvent({
          event: SecurityEvent.AUTH_FAILURE,
          ipAddress: (req as any).hashedIp,
          additionalData: { reason: 'admin_login_invalid_password', adminId: admin.id, failedAttempts: newFailedAttempts }
        });

        return res.status(401).json({
          message: 'Invalid email or password',
          attemptsRemaining: 5 - newFailedAttempts
        });
      }

      const incident = admin.role === "moderator" ? await currentLockdown() : null;
      if (incident) {
        await recordBlock(incident, "login");
        return res.status(423).json({code:"ADMIN_LOCKDOWN",message:"Moderator sign-in is temporarily paused during emergency lockdown."});
      }
      if (admin.role === "moderator" && admin.accessReviewDueAt.getTime() <= Date.now()) {
        return res.status(403).json({message:"Moderator access is awaiting quarterly review. Contact a super admin."});
      }

      // The password is right, but sign-in is not finished: the session stays
      // half-open (no second_step_at, 10 minutes) until the second step. The
      // failed-attempt counter is cleared only then, so wrong codes and wrong
      // passwords share the 5-attempt limit.
      const sessionToken = await beginAdminSession(admin, req.get("user-agent") ?? "");
      if (!sessionToken) return res.status(401).json({ message: 'Sign in again to continue.' });
      res.cookie('adminSessionToken', sessionToken, adminCookieOptions(PENDING_SESSION_MS));

      logSecurityEvent({
        event: SecurityEvent.SESSION_CREATED,
        ipAddress: (req as any).hashedIp,
        additionalData: { adminId: admin.id, email: maskEmail(admin.email), secondStep: 'pending' }
      });

      res.json({
        message: 'Password accepted',
        step: admin.twoStepEnabledAt ? 'code' : 'setup',
        admin: {
          id: admin.id,
          email: admin.email,
          role: admin.role,
          mustChangePassword: admin.mustChangePassword
        }
      });
    } catch (error) {
      console.error('Admin login error:', safeDbError(error));
      res.status(500).json({ message: 'Login failed' });
    }
  });

  // Admin logout
  app.post('/api/admin/auth/logout', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const token = req.cookies?.adminSessionToken;

      if (token) {
        await storage.deleteAdminSession(token);
      }

      res.clearCookie('adminSessionToken', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
        sameSite: 'strict',
      });

      res.json({ message: 'Logged out successfully' });
    } catch (error) {
      console.error('Admin logout error:', error);
      res.status(500).json({ message: 'Logout failed' });
    }
  });

  // Check admin session authentication
  app.get('/api/admin/check-auth', apiLimiter, async (req, res) => {
    try {
      const token = req.cookies?.adminSessionToken;

      if (!token) {
        return res.json({ isAdmin: false });
      }

      const result = await storage.getAdminSession(token);

      if (!result) {
        res.clearCookie('adminSessionToken', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
          sameSite: 'strict',
        });
        return res.json({ isAdmin: false });
      }

      // Password accepted, second step still to do: say which one.
      if (!result.session.secondStepAt) {
        return res.json({ isAdmin: false, pendingStep: result.admin.twoStepEnabledAt ? 'code' : 'setup' });
      }

      res.json({
        isAdmin: true,
        clock: adminClock(result.session),
        admin: {
          id: result.admin.id,
          email: result.admin.email,
          role: result.admin.role,
          temporary: result.temporary.map(t=>({...t,remainingMs:Math.max(0,Date.parse(t.expiresAt)-Date.now())})),
          permissions: effectivePermissions(result.admin.role,result.admin.permissions,result.temporary.map(t=>t.permission)),
          mustChangePassword: result.admin.mustChangePassword
        }
      });
    } catch (error) {
      console.error('Admin auth check error:', error);
      res.status(500).json({ message: 'Failed to check admin status' });
    }
  });

  // Get CSRF token for admin (requires admin authentication)
  app.get('/api/admin/csrf-token', requireAdmin, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;

      // Generate CSRF token (using admin.userId since CSRF tokens table references users table)
      const csrfToken = await storage.generateCsrfToken(admin.userId);

      res.json({ token: csrfToken });
    } catch (error) {
      console.error('CSRF token generation error:', error);
      res.status(500).json({ message: 'Failed to generate CSRF token' });
    }
  });

  // Change password (requires admin session)
  app.post('/api/admin/auth/change-password', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { currentPassword, newPassword } = req.body;

      if (!currentPassword || !newPassword) {
        return res.status(400).json({ message: 'Current password and new password are required' });
      }

      // Get full admin record
      const fullAdmin = await storage.getAdminById(admin.id);
      if (!fullAdmin) {
        return res.status(404).json({ message: 'Admin not found' });
      }

      // Verify current password
      const isValid = await verifyPassword(currentPassword, fullAdmin.passwordHash);
      if (!isValid) {
        return res.status(401).json({ message: 'Current password is incorrect' });
      }

      // Validate new password strength
      const validation = validatePasswordStrength(newPassword);
      if (!validation.isValid) {
        return res.status(400).json({
          message: 'Password does not meet requirements',
          errors: validation.errors
        });
      }

      // Hash and update password
      const newPasswordHash = await hashPassword(newPassword);
      await storage.updateAdminPassword(admin.id, newPasswordHash, false);

      // Log password change
      await storage.logAdminAction({
        adminId: admin.userId, // Use userId since admin_action_logs references users table
        action: 'change_password',
        targetType: 'admin',
        targetId: admin.userId,
        details: {},
        ipAddress: (req as any).hashedIp,
      });

      res.json({ message: 'Password changed successfully' });
    } catch (error) {
      console.error('Change password error:', error);
      res.status(500).json({ message: 'Failed to change password' });
    }
  });

  // Request password reset
  app.post('/api/admin/auth/request-reset', passwordResetLimiter, async (req, res) => {
    try {
      const { email } = req.body;

      if (!email || !validateEmail(email)) {
        return res.status(400).json({ message: 'Valid email address is required' });
      }

      const admin = await storage.getAdminByEmail(email.toLowerCase().trim());

      // Always return success to prevent email enumeration
      const successMessage = 'If an admin account exists with that email, a password reset link has been sent.';

      if (!admin) {
        // Still log the attempt
        logSecurityEvent({
          event: SecurityEvent.AUTH_FAILURE,
          ipAddress: (req as any).hashedIp,
          additionalData: { reason: 'password_reset_unknown_email', email: maskEmail(email) }
        });
        return res.json({ message: successMessage });
      }

      // Check if email service is configured
      if (!isEmailConfigured()) {
        console.error('Cannot send password reset email: Email service not configured');
        return res.status(503).json({
          message: 'Email service is not configured. Please contact your system administrator.'
        });
      }

      // Generate reset token (cryptographically secure)
      const resetToken = randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await storage.createPasswordResetToken({
        adminId: admin.id,
        token: resetToken,
        expiresAt,
        usedAt: null
      });

      // Send reset email — MUST use the admin panel's reset route; the default
      // user path (/password-reset/:token) posts to the user reset API.
      await sendPasswordResetEmail(admin.email, resetToken, admin.email, `${adminPanelPath()}/reset-password`);

      logSecurityEvent({
        event: SecurityEvent.AUTH_FAILURE,
        ipAddress: (req as any).hashedIp,
        additionalData: { reason: 'password_reset_requested', adminId: admin.id }
      });

      res.json({ message: successMessage });
    } catch (error) {
      console.error('Request password reset error:', error);
      res.status(500).json({ message: 'Failed to process password reset request' });
    }
  });

  // Reset password with token
  app.post('/api/admin/auth/reset-password', apiLimiter, async (req, res) => {
    try {
      const { token, newPassword } = req.body;

      if (!token || !newPassword) {
        return res.status(400).json({ message: 'Token and new password are required' });
      }

      // Validate new password strength
      const validation = validatePasswordStrength(newPassword);
      if (!validation.isValid) {
        return res.status(400).json({
          message: 'Password does not meet requirements',
          errors: validation.errors
        });
      }

      // Get and validate reset token
      const resetToken = await storage.getPasswordResetToken(token);

      if (!resetToken) {
        return res.status(400).json({ message: 'Invalid or expired reset token' });
      }

      // Get admin record to get userId for logging
      const adminRecord = await storage.getAdminById(resetToken.adminId);
      if (!adminRecord) {
        return res.status(404).json({ message: 'Admin not found' });
      }

      // Hash new password
      const newPasswordHash = await hashPassword(newPassword);

      // Update password
      await storage.updateAdminPassword(resetToken.adminId, newPasswordHash, false);

      // Mark token as used
      await storage.markPasswordResetTokenAsUsed(resetToken.id);

      // Invalidate all existing sessions for this admin
      await storage.deleteAdminSessionsByAdminId(resetToken.adminId);

      // Log password reset (use userId since admin_action_logs references users table)
      await storage.logAdminAction({
        adminId: adminRecord.userId,
        action: 'reset_password',
        targetType: 'admin',
        targetId: adminRecord.userId,
        details: {},
        ipAddress: (req as any).hashedIp,
      });

      logSecurityEvent({
        event: SecurityEvent.AUTH_FAILURE,
        ipAddress: (req as any).hashedIp,
        additionalData: { reason: 'password_reset_completed', adminId: resetToken.adminId }
      });

      res.json({ message: 'Password reset successfully. Please log in with your new password.' });
    } catch (error) {
      console.error('Reset password error:', error);
      res.status(500).json({ message: 'Failed to reset password' });
    }
  });

  // ========== LEGACY CHECK (keeping for backwards compatibility, but deprecated) ==========

  // Old check-auth endpoint (deprecated - kept for backwards compatibility)
  app.get('/api/admin/check-auth-legacy', authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      const admin = await storage.getAdminByUserId(user.id);

      if (!admin || admin.suspendedAt || (admin.role === "moderator" && await currentLockdown())) {
        return res.json({ isAdmin: false });
      }

      res.json({
        isAdmin: true,
        role: admin.role,
        adminId: admin.id,
      });
    } catch (error) {
      console.error('Admin auth check error:', error);
      res.status(500).json({ message: 'Failed to check admin status' });
    }
  });

  registerModerationRoutes(app);

  // ========== REPORT MANAGEMENT ==========

  // Get all reports (with filters)
  app.get('/api/admin/reports', requireAccess("cases"), apiLimiter, async (req, res) => {
    try {
      const { status, limit = '50', offset = '0' } = req.query;

      const id = req.query.id;
      if (id !== undefined && (typeof id !== 'string' || !UUID_RE.test(id))) {
        return res.status(400).json({ message: 'Invalid report ID' });
      }
      const reports = await storage.getAllReports(
        status as string | undefined,
        parseInt(limit as string),
        parseInt(offset as string), id
      );

      const admin = (req as Request).admin!;
      const aged = admin.permissions.includes("evidence") ? await reportsWithAgeStatus(reports) : reports;
      const investigate = admin.permissions.includes("investigations");
      const cases = investigate ? await reportsWithEvasionStatus(aged) : aged;
      const queue = await withCaseWork(await withGuidance(cases), admin.userId);
      res.json(investigate ? queue : queue.map(({reporter, ...row}) => ({
        ...row, reporter: { id: reporter.id, username: reporter.username },
      })));
    } catch (error) {
      console.error('Get admin reports error:', error);
      res.status(500).json({ message: 'Failed to fetch reports' });
    }
  });

  app.post("/api/admin/reports/:id/age-verification", requireAccess("evidence"), csrfProtection, apiLimiter, async (req, res) => {
    const reportId = req.params.id;
    res.set("Cache-Control", "no-store");
    if (!UUID_RE.test(reportId)) return res.status(400).json({message:"Invalid report."});
    try {
      if (req.body?.action === "refresh") {
        const check = await refreshAgeCheck({reportId});
        if (check) return res.json({check});
      } else if (req.body?.action === "request" && req.body.reviewedAgeEvidence === true) {
        const userId = await requestAgeCheck(reportId, (req as any).admin.userId);
        if (userId) {
          closeForReview(userId);
          return res.json({success:true});
        }
      } else {
        return res.status(400).json({message:"Review the evidence first."});
      }
      res.status(409).json({message:"Check unavailable or already requested. Refresh the case and try again later."});
    } catch {
      res.status(503).json({message:"Age check service unavailable."});
    }
  });

  // Take action on a report
  app.patch('/api/admin/reports/:id/action', requireAccess("cases"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const { action, adminNotes } = req.body;
      const admin = (req as any).admin;

      if ((action === 'ban_user' || action === 'suspend_user') && !(req as Request).admin!.permissions.includes('bans')) {
        return res.status(403).json({message:"Ban permission required."});
      }
      if (!['dismiss', 'ban_user', 'warn_user', 'restrict_user', 'suspend_user', 'escalate'].includes(action)) {
        return res.status(400).json({ message: 'Invalid action' });
      }

      const report = await storage.getReportById(id);
      if (!report) {
        return res.status(404).json({ message: 'Report not found' });
      }

      if (report.status !== 'pending') {
        return res.status(409).json({ message: 'This report was already closed. Refresh the queue.' });
      }
      if (report.contextType === "pilot") {
        const decision = pilotDecision.safeParse({action, ...(req.body.feedback !== undefined && {feedback:req.body.feedback})});
        if (!decision.success || req.body.observation !== undefined || req.body.flagAssessment !== undefined) {
          return res.status(400).json({message:"Enter an independent classification. Only a confirmed issue can support enforcement."});
        }
        const result = await resolvePilot({
          reportId:id, adminId:admin.userId, decision:decision.data,
          notes:typeof adminNotes === "string" ? sanitizeText(adminNotes,500) : undefined,
          ipAddress:(req as any).hashedIp,
        });
        if ("error" in result) return res.status(409).json({message:result.error});
        if (result.status === "pending") requestAlertCheck();
        else if (action === "ban_user") disconnectUser(report.reportedUserId);
        else if (action === "warn_user" || action === "restrict_user") {
          await sendModerationNotice(report.reportedUserId, action === "warn_user" ? "warn" : "restrict",result.reason);
        }
        return res.json({success:true,newStatus:result.status});
      }
      if (action === "escalate" || req.body.feedback !== undefined) {
        return res.status(400).json({message:"This action requires a pilot case."});
      }
      const observation = observationInput.safeParse(req.body.observation);
      if (!observation.success) return res.status(400).json({ message: "Invalid observation label" });
      const assessment = z.enum(flagAssessments).optional().safeParse(req.body.flagAssessment);
      if (!assessment.success || (assessment.data && report.contextType !== "auto") ||
          (assessment.data === "false_positive" && action !== "dismiss")) {
        return res.status(400).json({ message: "Invalid automatic flag assessment" });
      }
      if (isEvasionCase(report) && action === "ban_user" &&
          (assessment.data !== "confirmed" || typeof adminNotes !== "string" || !sanitizeText(adminNotes,500).trim())) {
        return res.status(400).json({message:"Confirm the match and document independent evidence before banning."});
      }
      if (isHoldCase(report) || isAgeConcern(report) || isEvasionCase(report)) {
        if (action !== "dismiss" && req.body.expectedGuidance != null)
          return res.status(409).json({message:"Safety review required. Refresh the case."});
        if (action !== "dismiss" && action !== "ban_user") {
          return res.status(400).json({message:"Review the safety hold and either dismiss or confirm a ban."});
        }
        const newStatus = await resolveSafetyHold({
          reportId:id, adminId:admin.userId, action, assessment:assessment.data,
          notes:typeof adminNotes === "string" ? sanitizeText(adminNotes,500) : undefined,
          ipAddress:(req as any).hashedIp,
        });
        if (!newStatus) return res.status(409).json({message:"Case closed, assigned to another reviewer or original ban inactive. Refresh the queue."});
        if (action === "ban_user") disconnectUser(report.reportedUserId);
        await recordObservation("user", id, admin.userId, observation.data);
        return res.json({success:true,newStatus});
      }
      const result = await resolveReport({
        kind: "user", id, adminId: admin.userId, action, assessment: assessment.data,
        expectedGuidance: req.body.expectedGuidance,
        notes: typeof adminNotes === "string" ? sanitizeText(adminNotes, 500) : undefined,
        ipAddress: (req as any).hashedIp,
      });
      if (!result || "missing" in result) return res.status(409).json({message:"Case closed, reassigned or awaiting another reviewer. Refresh the queue."});
      if (result.code !== undefined) return res.status(result.code).json({message:result.error});
      const newStatus = result.status;
      if (action === "ban_user" || action === "suspend_user") {
        disconnectUser(report.reportedUserId);
        logSecurityEvent({
          event: SecurityEvent.USER_REPORTED, userId:admin.userId, targetUserId:report.reportedUserId,
          ipAddress:(req as any).hashedIp, additionalData:{action:action === "suspend_user" ? "admin_suspend_from_report" : "admin_ban_from_report", reportId:id},
        });
      } else if (action === "warn_user" || action === "restrict_user") {
        await sendModerationNotice(report.reportedUserId, action === "warn_user" ? "warn" : "restrict", result.reason);
      }
      await recordObservation("user", id, admin.userId, observation.data);

      res.json({ success: true, newStatus });
    } catch (error) {
      console.error('Report action error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to process report action' });
    }
  });

  registerEvidence(app);
  registerApprovals(app,disconnectUser,closeForReview);

  // ========== USER MANAGEMENT ==========

  // Get all users (with pagination and search)
  app.get('/api/admin/users', requireAccess("investigations"), apiLimiter, async (req, res) => {
    try {
      const { limit = '50', offset = '0', search } = req.query;

      const users = await storage.getAllUsersWithBanStatus(
        parseInt(limit as string),
        parseInt(offset as string),
        search as string | undefined
      );

      res.json(users);
    } catch (error) {
      console.error('Get admin users error:', error);
      res.status(500).json({ message: 'Failed to fetch users' });
    }
  });

  // Ban a user
  app.post('/api/admin/users/:id/ban', requireAccess("bans"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const { reason, duration } = req.body; // duration in hours, null = permanent
      const admin = (req as any).admin;

      if (!reason || typeof reason !== 'string') {
        return res.status(400).json({ message: 'Ban reason is required' });
      }

      if (await hasConflict(admin.userId,id)) return res.status(403).json({message:conflictMessage});
      const policy = z.enum(appealPolicies).default("legacy").safeParse(req.body.appealPolicy);
      if (!policy.success) return res.status(400).json({ message: "Invalid ban category." });
      const sanitizedReason = sanitizeText(reason, 500);

      let expiresAt: Date | null = null;
      if (duration && typeof duration === 'number' && duration > 0) {
        expiresAt = new Date(Date.now() + duration * 60 * 60 * 1000);
      }

      await storage.banUserWithHistory(
        {
          userId: id,
          bannedBy: admin.userId,
          reason: sanitizedReason,
          appealPolicy: policy.data,
          expiresAt,
          isActive: true,
        },
        { reason: sanitizedReason, reportId: null, createdBy: admin.userId, directDuration: expiresAt ? duration : null },
      );
      disconnectUser(id);

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'ban_user',
        targetType: 'user',
        targetId: id,
        details: { reason: sanitizedReason, duration, expiresAt },
        ipAddress: (req as any).hashedIp,
      });

      logSecurityEvent({
        event: SecurityEvent.USER_REPORTED,
        userId: admin.userId,
        targetUserId: id,
        ipAddress: (req as any).hashedIp,
        additionalData: { action: 'admin_ban_user', reason: sanitizedReason },
      });

      res.json({ success: true, message: 'User banned successfully' });
    } catch (error) {
      console.error('Ban user error:', error);
      res.status(500).json({ message: 'Failed to ban user' });
    }
  });

  // ========== SPAM WAVES: SAME NETWORK, BULK BAN, NETWORK BANS ==========
  // The hashed sign-up IP (users.signup_ip_hash) is used here server-side
  // only: no response and no audit row ever carries it. Admins act on a user
  // ("ban this person's network"), never on a hash.

  // Accounts created from the same network as this user, and optionally the
  // accounts created within ±1 hour of it (?window=1h).
  app.get('/api/admin/users/:id/same-network', requireAccess("investigations"), apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(id)) return res.status(404).json({ message: 'User not found' });
      const user = await storage.getUser(id);
      if (!user) return res.status(404).json({ message: 'User not found' });

      const hash = await storage.getSignupIpHash(id);
      const sameNetwork = hash ? await storage.getUsersBySignupIpHash(hash, id) : [];
      let createdNearby: Awaited<ReturnType<typeof storage.getUsersCreatedBetween>> | undefined;
      if (req.query.window === '1h' && user.createdAt) {
        const at = new Date(user.createdAt).getTime();
        createdNearby = await storage.getUsersCreatedBetween(new Date(at - 3600_000), new Date(at + 3600_000), id);
      }
      res.json({ networkKnown: !!hash, users: sameNetwork, ...(createdNearby ? { createdNearby } : {}) });
    } catch (error) {
      console.error('Same-network lookup error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to load accounts' });
    }
  });

  // Refuse new sign-ups from this user's sign-up network for 1–365 days.
  const ipBanSchema = z.object({
    userId: z.string().regex(UUID_RE),
    reason: z.string().trim().min(1).max(500),
    days: z.number().int().min(1).max(365),
  });
  app.post('/api/admin/ip-bans', requireAccess("bans"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const parsed = ipBanSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: 'Send a user id, a reason and 1 to 365 days' });
      }
      const admin = (req as any).admin;
      const { userId, days } = parsed.data;
      const reason = sanitizeText(parsed.data.reason, 500);
      if(await hasConflict(admin.userId,userId))return res.status(403).json({message:conflictMessage});
      const hash = await storage.getSignupIpHash(userId);
      if (!hash) {
        return res.status(409).json({ message: "This account's sign-up network is not known (it signed up before networks were recorded)." });
      }
      const ban = await storage.createIpBan({
        ipHash: hash, reason, createdBy: admin.userId,
        expiresAt: new Date(Date.now() + days * 24 * 3600_000),
      });
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'create_ip_ban',
        targetType: 'user',
        targetId: userId,
        details: { ipBanId: ban.id, reason, days },
        ipAddress: (req as any).hashedIp,
      });
      res.json({
        ipBan: { id: ban.id, reason: ban.reason, createdBy: ban.createdBy, expiresAt: ban.expiresAt, createdAt: ban.createdAt },
      });
    } catch (error) {
      console.error('Create IP ban error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to ban network' });
    }
  });

  app.get('/api/admin/ip-bans', requireAccess("bans"), apiLimiter, async (_req, res) => {
    try {
      res.json({ ipBans: await storage.listIpBans() });
    } catch (error) {
      console.error('List IP bans error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to load network bans' });
    }
  });

  app.delete('/api/admin/ip-bans/:id', requireAccess("bans"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(id) || !(await storage.deleteIpBan(id))) {
        return res.status(404).json({ message: 'Network ban not found' });
      }
      const admin = (req as any).admin;
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'delete_ip_ban',
        targetType: 'ip_ban',
        targetId: id,
        details: {},
        ipAddress: (req as any).hashedIp,
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Delete IP ban error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to lift network ban' });
    }
  });

  // Grant Pro (Phase-1 billing stand-in; replaced by the Beans economy later)
  app.post('/api/admin/users/:id/pro', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const { days } = req.body;
      const admin = (req as any).admin;
      if (!Number.isInteger(days) || days <= 0 || days > 3650) {
        return res.status(400).json({ message: 'days must be an integer between 1 and 3650' });
      }
      const user = await storage.grantPro(id, days);
      if (!user) return res.status(404).json({ message: 'User not found' });
      await storage.logAdminAction({
        adminId: admin.userId, action: 'grant_pro', targetType: 'user', targetId: id,
        details: { days, proExpiresAt: user.proExpiresAt }, ipAddress: (req as any).hashedIp,
      });
      res.json({ success: true, proExpiresAt: user.proExpiresAt });
    } catch (error) {
      console.error('Grant Pro error:', error);
      res.status(500).json({ message: 'Failed to grant Pro' });
    }
  });

  // Revoke Pro
  app.delete('/api/admin/users/:id/pro', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const admin = (req as any).admin;
      const user = await storage.revokePro(id);
      if (!user) return res.status(404).json({ message: 'User not found' });
      await storage.logAdminAction({
        adminId: admin.userId, action: 'revoke_pro', targetType: 'user', targetId: id,
        details: {}, ipAddress: (req as any).hashedIp,
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Revoke Pro error:', error);
      res.status(500).json({ message: 'Failed to revoke Pro' });
    }
  });

  // ========== JOINING RULE ==========

  // admin_action_logs.target_id is a NOT NULL uuid, and a settings change has no
  // row id to point at — use the nil UUID so the audit write cannot fail.
  const SETTINGS_AUDIT_TARGET_ID = '00000000-0000-0000-0000-000000000000';

  // Full policy INCLUDING the venue coordinates — admin only. The public
  // GET /api/join/policy never returns them.
  app.get('/api/admin/join-policy', requireAccess("settings"), apiLimiter, async (_req, res) => {
    try {
      res.json(await getJoinPolicy());
    } catch (error) {
      console.error('Get join policy error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to load the joining rule' });
    }
  });

  app.put('/api/admin/join-policy', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const previousRule = (await getJoinPolicy()).rule;
      const policy = await setJoinPolicy(req.body, admin.userId);
      // No coordinates in the audit trail: the venue's position stays in one place.
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'update_join_policy',
        targetType: 'server_settings',
        targetId: SETTINGS_AUDIT_TARGET_ID,
        details: { previousRule, rule: policy.rule, venueName: policy.venueName, radiusMeters: policy.radiusMeters },
        ipAddress: (req as any).hashedIp,
      });
      res.json(policy);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid joining rule', errors: error.issues });
      }
      console.error('Update join policy error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to save the joining rule' });
    }
  });

  // ========== SERVER IDENTITY ==========

  // The name and operator that GET /api/server-info shows to people before they join.
  app.get('/api/admin/server-identity', requireAccess("settings"), apiLimiter, async (_req, res) => {
    try {
      res.json(await getServerIdentity());
    } catch (error) {
      console.error('Get server identity error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to load the server details' });
    }
  });

  app.put('/api/admin/server-identity', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const identity = await setServerIdentity(req.body, admin.userId);
      // The contact is often an email address; keep it out of the audit trail.
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'update_server_identity',
        targetType: 'server_settings',
        targetId: SETTINGS_AUDIT_TARGET_ID,
        details: { name: identity.name, operatorName: identity.operatorName, hasContact: identity.operatorContact !== null },
        ipAddress: (req as any).hashedIp,
      });
      res.json(identity);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid server details', errors: error.issues });
      }
      console.error('Update server identity error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to save the server details' });
    }
  });

  const inviteRequestId = z.string().uuid();

  // Invite request review queue (closed beta).
  app.get('/api/admin/invite-requests', requireAccess("settings"), apiLimiter, async (req, res) => {
    try {
      const raw = String(req.query.status ?? 'pending');
      const status: InviteRequestStatus =
        raw === 'approved' || raw === 'denied' ? raw : 'pending';
      res.json(await listInviteRequests(status));
    } catch (error) {
      console.error('List invite requests error:', error);
      res.status(500).json({ message: 'Failed to load invite requests' });
    }
  });

  app.post('/api/admin/invite-requests/:id/approve', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      if (!inviteRequestId.safeParse(req.params.id).success) return res.status(404).json({ message: 'Request not found' });
      const admin = (req as any).admin;
      const result = await approveInviteRequest(req.params.id);
      if (result.outcome === 'not_found') return res.status(404).json({ message: 'Request not found' });
      if (result.outcome === 'conflict') return res.status(409).json({ message: 'Request already reviewed' });
      // Email AFTER the committed approval — a send failure must not roll it back;
      // emailSent=false surfaces the manual-delivery path in the queue UI.
      let emailSent = false;
      if (isEmailConfigured()) {
        emailSent = await sendInviteCodeEmail(result.email, result.code);
        if (emailSent) {
          try {
            await markInviteEmailSent(req.params.id);
          } catch (markError) {
            // Approval is committed and the email was delivered — a bookkeeping
            // failure must not 500 the request (a retry would 409). No email in logs.
            console.error('Mark invite email sent error (approval unaffected):', markError);
          }
        }
      }
      // NOTE: no requester email in details — the DELETE endpoint is a GDPR
      // erasure, and an email copied into audit rows would survive it.
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'approve_invite_request',
        targetType: 'invite_request',
        targetId: req.params.id,
        details: { emailSent },
        ipAddress: (req as any).hashedIp,
      });
      res.json({ status: 'approved', code: formatCode(result.code), emailSent });
    } catch (error) {
      console.error('Approve invite request error:', error);
      res.status(500).json({ message: 'Failed to approve request' });
    }
  });

  app.post('/api/admin/invite-requests/:id/deny', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      if (!inviteRequestId.safeParse(req.params.id).success) return res.status(404).json({ message: 'Request not found' });
      const admin = (req as any).admin;
      const outcome = await denyInviteRequest(req.params.id);
      if (outcome === 'not_found') return res.status(404).json({ message: 'Request not found' });
      if (outcome === 'conflict') return res.status(409).json({ message: 'Request already reviewed' });
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'deny_invite_request',
        targetType: 'invite_request',
        targetId: req.params.id,
        details: {},
        ipAddress: (req as any).hashedIp,
      });
      res.json({ status: 'denied' });
    } catch (error) {
      console.error('Deny invite request error:', error);
      res.status(500).json({ message: 'Failed to deny request' });
    }
  });

  app.delete('/api/admin/invite-requests/:id', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      if (!inviteRequestId.safeParse(req.params.id).success) return res.status(404).json({ message: 'Request not found' });
      const admin = (req as any).admin;
      if (!(await deleteInviteRequest(req.params.id))) return res.status(404).json({ message: 'Request not found' });
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'delete_invite_request',
        targetType: 'invite_request',
        targetId: req.params.id,
        details: {},
        ipAddress: (req as any).hashedIp,
      });
      res.json({ status: 'deleted' });
    } catch (error) {
      console.error('Delete invite request error:', error);
      res.status(500).json({ message: 'Failed to delete request' });
    }
  });

  // Delete a user account
  app.delete('/api/admin/users/:id', requireAccess("deleteAccounts"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const admin = (req as any).admin;

      // Prevent deleting another admin (except super_admin can delete moderators)
      const targetAdmin = await storage.getAdminByUserId(id);
      if (targetAdmin) {
        if (admin.role !== 'super_admin') {
          return res.status(403).json({ message: 'Cannot delete admin users' });
        }
        if (targetAdmin.role === 'super_admin' && targetAdmin.userId !== admin.userId) {
          return res.status(403).json({ message: 'Cannot delete other super admins' });
        }
      }

      // Prevent self-deletion
      if (id === admin.userId) {
        return res.status(400).json({ message: 'Cannot delete your own account' });
      }

      if(await hasConflict(admin.userId,id))return res.status(403).json({message:conflictMessage});
      await storage.deleteUserCompletely(id);
      endLiveSessions(id);

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'delete_user',
        targetType: 'user',
        targetId: id,
        details: {},
        ipAddress: (req as any).hashedIp,
      });

      logSecurityEvent({
        event: SecurityEvent.USER_CREATED,
        userId: admin.userId,
        ipAddress: (req as any).hashedIp,
        additionalData: { action: 'admin_delete_user', targetUserId: id },
      });

      res.json({ success: true, message: 'User deleted successfully' });
    } catch (error) {
      console.error('Delete user error:', error);
      res.status(500).json({ message: 'Failed to delete user' });
    }
  });

  // ========== CONTENT MODERATION ==========

  // Get all posts (with pagination)
  app.get('/api/admin/posts', requireAccess("cases"), apiLimiter, async (req, res) => {
    try {
      const { limit = '50', offset = '0' } = req.query;

      const posts = await storage.getAllPosts(
        parseInt(limit as string),
        parseInt(offset as string)
      );

      const investigate = (req as Request).admin!.permissions.includes("investigations");
      res.json(investigate ? posts : posts.map(({id, userId, content, createdAt, author}) => ({
        id, userId, content, createdAt,
        author: { id: author.id, username: author.username, averageRating: author.averageRating },
      })));
    } catch (error) {
      console.error('Get admin posts error:', error);
      res.status(500).json({ message: 'Failed to fetch posts' });
    }
  });

  // Delete any post
  app.delete('/api/admin/posts/:id', requireAccess("cases"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const admin = (req as any).admin;

      // Read before deleting: the author is told afterwards (registered authors only).
      const post = await storage.getPostById(id);
      const deleted = await storage.deletePost(id, undefined, admin.userId);

      if (!deleted) {
        return res.status(404).json({ message: 'Post not found' });
      }
      if (post) void notifyPostRemoved({ userId: post.userId, postedAt: post.createdAt });

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'delete_post',
        targetType: 'post',
        targetId: id,
        details: {},
        ipAddress: (req as any).hashedIp,
      });

      res.json({ success: true, message: 'Post deleted successfully' });
    } catch (error) {
      console.error('Delete post error:', error);
      res.status(500).json({ message: 'Failed to delete post' });
    }
  });

  // ========== POST REPORT MANAGEMENT ==========

  // Get all post reports (with filters)
  app.get('/api/admin/post-reports', requireAccess("cases"), apiLimiter, async (req, res) => {
    try {
      const { status, limit = '50', offset = '0' } = req.query;

      const id = req.query.id;
      if (id !== undefined && (typeof id !== 'string' || !UUID_RE.test(id))) {
        return res.status(400).json({ message: 'Invalid report ID' });
      }
      const reports = await storage.getAllPostReports(
        status as string | undefined,
        parseInt(limit as string),
        parseInt(offset as string), id
      );

      // Post snapshots are shown inline, including for live posts.
      // Audit each page without copying its contents into the log.
      const shown = reports.filter(r => r.post.content != null).map(r => r.id);
      if (shown.length) {
        const audit = await storage.logAdminAction({
          adminId: (req as any).admin.userId,
          action: 'review_post_report',
          targetType: 'report',
          targetId: shown[0],
          details: { viewedEvidence: true, reportIds: shown },
          ipAddress: (req as any).hashedIp,
        });
        if (!audit) return res.status(503).json({message:"Evidence audit is unavailable."});
      }
      res.set('Cache-Control', 'no-store').json(await withCaseWork(reports,(req as any).admin.userId));
    } catch (error) {
      console.error('Get admin post reports error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to fetch post reports' });
    }
  });

  // Take action on a post report
  app.patch('/api/admin/post-reports/:id/action', requireAccess("cases"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const { action, adminNotes } = req.body;
      const admin = (req as any).admin;

      const observation = observationInput.safeParse(req.body.observation);
      if (!observation.success) return res.status(400).json({ message: "Invalid observation label" });
      if (!['dismiss', 'delete_post', 'review'].includes(action)) {
        return res.status(400).json({ message: 'Invalid action' });
      }

      // Get the report first
      const report = await storage.getPostReportById(id);

      if (!report) {
        return res.status(404).json({ message: 'Report not found' });
      }
      if (report.status !== 'pending') {
        return res.status(409).json({ message: 'This report was already closed. Refresh the queue.' });
      }

      const result = await resolveReport({
        kind:"post", id, adminId:admin.userId, action,
        notes: typeof adminNotes === "string" ? sanitizeText(adminNotes,500) : undefined,
        ipAddress:(req as any).hashedIp,
      });
      if (!result) return res.status(409).json({message:"Case closed, reassigned or awaiting another reviewer. Refresh the queue."});
      if ("missing" in result) return res.status(404).json({message:"Post not found or already deleted"});
      if (result.code !== undefined) return res.status(result.code).json({message:result.error});
      const newStatus = result.status;
      await recordObservation("post", id, admin.userId, observation.data);
      // After the commit, and never awaited: mail must not delay or fail the decision.
      if (result.removedPost) void notifyPostRemoved(result.removedPost);

      res.json({ success: true, newStatus });
    } catch (error) {
      console.error('Post report action error:', error);
      res.status(500).json({ message: 'Failed to process post report action' });
    }
  });

  // ========== TRIVIA QUESTION MANAGEMENT ==========

  // List questions with filtering and pagination
  app.get('/api/admin/trivia/questions', requireAccess("trivia"), apiLimiter, async (req, res) => {
    try {
      const filters = triviaQuestionFiltersSchema.parse(req.query);

      // Parse pagination
      const page = parseInt(filters.page);
      const limit = Math.min(parseInt(filters.limit), 100);

      // Parse isActive filter
      let isActive: boolean | undefined;
      if (filters.isActive === 'true') isActive = true;
      else if (filters.isActive === 'false') isActive = false;

      // Get questions
      const { questions, total } = await storage.getTriviaQuestions({
        interest: filters.interest,
        difficulty: filters.difficulty,
        isActive,
        status: filters.status,
        page,
        limit,
      });

      // Build pagination metadata
      const totalPages = Math.ceil(total / limit);

      res.json({
        questions,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNext: page < totalPages,
          hasPrev: page > 1,
        },
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid query parameters', errors: error.issues });
      }
      console.error('Error fetching trivia questions:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Get single question
  app.get('/api/admin/trivia/questions/:id', requireAccess("trivia"), apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;

      // Validate UUID format
      if (!id.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
        return res.status(400).json({ message: 'Invalid question ID format' });
      }

      const question = await storage.getTriviaQuestion(id);

      if (!question) {
        return res.status(404).json({ message: 'Question not found' });
      }

      res.json(question);
    } catch (error) {
      console.error('Error fetching trivia question:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Create new question
  app.post('/api/admin/trivia/questions', requireAccess("trivia"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const data = insertTriviaQuestionSchema.parse(req.body);

      const question = await storage.createTriviaQuestion(data);

      if (!question) {
        return res.status(409).json({ message: 'A duplicate question already exists' });
      }

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId, // admin_action_logs.admin_id references users.id
        action: 'create_trivia_question',
        targetType: 'trivia_question',
        targetId: question.id,
        details: { interest: data.interest, difficulty: data.difficulty },
        ipAddress: (req as any).hashedIp,
      });

      res.status(201).json(question);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Validation error', errors: error.issues });
      }
      console.error('Error creating trivia question:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Update question
  app.put('/api/admin/trivia/questions/:id', requireAccess("trivia"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { id } = req.params;

      // Validate UUID format
      if (!id.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
        return res.status(400).json({ message: 'Invalid question ID format' });
      }

      const updates = updateTriviaQuestionSchema.parse(req.body);

      const updated = await storage.updateTriviaQuestion(id, updates);

      if (!updated) {
        return res.status(404).json({ message: 'Question not found' });
      }

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId, // admin_action_logs.admin_id references users.id
        action: 'update_trivia_question',
        targetType: 'trivia_question',
        targetId: id,
        details: updates,
        ipAddress: (req as any).hashedIp,
      });

      res.json(updated);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Validation error', errors: error.issues });
      }
      console.error('Error updating trivia question:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Approve / reject an AI-generated question in the review queue
  app.post('/api/admin/trivia/questions/:id/review', requireAccess("trivia"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { decision } = req.body as { decision: 'approve' | 'reject' };
      if (decision !== 'approve' && decision !== 'reject') return res.status(400).json({ message: 'decision must be approve|reject' });
      const updated = await storage.setTriviaStatus(req.params.id, decision === 'approve' ? 'published' : 'rejected');
      if (!updated) return res.status(404).json({ message: 'Question not found' });
      const admin = (req as any).admin;
      await storage.logAdminAction({ adminId: admin.userId, action: `trivia_${decision}`, targetType: 'trivia_question', targetId: updated.id, details: { status: updated.status }, ipAddress: (req as any).hashedIp });
      res.json({ question: updated });
    } catch (e: any) { res.status(500).json({ message: e?.message || 'Review failed' }); }
  });

  // Delete question (soft or hard)
  app.delete('/api/admin/trivia/questions/:id', requireAccess("trivia"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { id } = req.params;
      const permanent = req.query.permanent === 'true';

      // Validate UUID format
      if (!id.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
        return res.status(400).json({ message: 'Invalid question ID format' });
      }

      // Hard delete requires super_admin role
      if (permanent) {
        if (admin.role !== 'super_admin') {
          return res.status(403).json({
            message: 'Permanent deletion requires super_admin role',
            yourRole: admin.role
          });
        }

        const deleted = await storage.hardDeleteTriviaQuestion(id);

        if (!deleted) {
          return res.status(404).json({ message: 'Question not found' });
        }

        // Log admin action
        await storage.logAdminAction({
          adminId: admin.userId, // admin_action_logs.admin_id references users.id
          action: 'hard_delete_trivia_question',
          targetType: 'trivia_question',
          targetId: id,
          details: { permanent: true },
          ipAddress: (req as any).hashedIp,
        });
      } else {
        // Soft delete
        const deleted = await storage.softDeleteTriviaQuestion(id);

        if (!deleted) {
          return res.status(404).json({ message: 'Question not found' });
        }

        // Log admin action
        await storage.logAdminAction({
          adminId: admin.userId, // admin_action_logs.admin_id references users.id
          action: 'soft_delete_trivia_question',
          targetType: 'trivia_question',
          targetId: id,
          details: { permanent: false },
          ipAddress: (req as any).hashedIp,
        });
      }

      res.status(204).send();
    } catch (error) {
      console.error('Error deleting trivia question:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Bulk import questions
  app.post('/api/admin/trivia/questions/bulk', requireAccess("trivia"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { questions } = bulkTriviaQuestionsSchema.parse(req.body);

      const created = await storage.bulkCreateTriviaQuestions(questions);

      // DB-level dedup can skip every submitted question (all duplicates), leaving
      // `created` empty. admin_action_logs.target_id is NOT NULL, so only log when
      // at least one row was actually created.
      if (created.length > 0) {
        await storage.logAdminAction({
          adminId: admin.userId, // admin_action_logs.admin_id references users.id
          action: 'bulk_create_trivia_questions',
          targetType: 'trivia_question',
          targetId: created[0].id,
          details: { count: created.length, submitted: questions.length },
          ipAddress: (req as any).hashedIp,
        });
      }

      res.status(201).json({
        created: created.length,
        skipped: questions.length - created.length,
        questions: created,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Validation error', errors: error.issues });
      }
      console.error('Error bulk creating trivia questions:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Get question statistics
  app.get('/api/admin/trivia/stats', requireAccess("trivia"), apiLimiter, async (req, res) => {
    try {
      const stats = await storage.getQuestionStats();
      res.json(stats);
    } catch (error) {
      console.error('Error fetching trivia stats:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // ==============================
  // SupportBot Admin Endpoints
  // ==============================

  // Get bug reports
  app.get('/api/admin/support/bug-reports', requireAccess("support"), apiLimiter, async (req, res) => {
    try {
      const { status, priority, page, limit } = req.query;
      const reports = await storage.getAllBugReports({
        status: status as string,
        priority: priority as string,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });
      res.json(reports);
    } catch (error) {
      console.error('Error fetching bug reports:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Update bug report
  app.patch('/api/admin/support/bug-reports/:id', requireAccess("support"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { id } = req.params;
      const { status, priority, adminNotes } = req.body;

      const updated = await storage.updateBugReportStatus(id, {
        status,
        priority,
        adminNotes,
      });

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId, // admin_action_logs.admin_id references users.id
        action: 'update_bug_report',
        targetType: 'bug_report',
        targetId: id,
        details: { status, priority },
        ipAddress: (req as any).hashedIp,
      });

      res.json(updated);
    } catch (error) {
      console.error('Error updating bug report:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Get feature requests
  app.get('/api/admin/support/feature-requests', requireAccess("support"), apiLimiter, async (req, res) => {
    try {
      const { status, priority, page, limit } = req.query;
      const requests = await storage.getAllFeatureRequests({
        status: status as string,
        priority: priority as string,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });
      res.json(requests);
    } catch (error) {
      console.error('Error fetching feature requests:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Update feature request
  app.patch('/api/admin/support/feature-requests/:id', requireAccess("support"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { id } = req.params;
      const { status, priority, adminNotes } = req.body;

      const updated = await storage.updateFeatureRequestStatus(id, {
        status,
        priority,
        adminNotes,
      });

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId, // admin_action_logs.admin_id references users.id
        action: 'update_feature_request',
        targetType: 'feature_request',
        targetId: id,
        details: { status, priority },
        ipAddress: (req as any).hashedIp,
      });

      res.json(updated);
    } catch (error) {
      console.error('Error updating feature request:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // How often SupportBot was asked a question and how often it had no answer
  app.get('/api/admin/support/question-counts', requireAccess("support"), apiLimiter, async (_req, res) => {
    try {
      res.json(await getSupportQuestionCounts());
    } catch (error) {
      console.error('Error fetching SupportBot question counts:', describeDbError(error));
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Get FAQ entries
  app.get('/api/admin/support/faqs', requireAccess("support"), apiLimiter, async (req, res) => {
    try {
      const faqs = await storage.getAllFaqEntries();
      res.json(faqs);
    } catch (error) {
      console.error('Error fetching FAQ entries:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });

  // Update FAQ entry (admin only)
  app.patch('/api/admin/support/faqs/:id', requireAccess("support"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const { id } = req.params;
      const updates = req.body;

      const updated = await storage.updateFaqEntry(id, updates);

      // Log admin action
      await storage.logAdminAction({
        adminId: admin.userId, // admin_action_logs.admin_id references users.id
        action: 'update_faq_entry',
        targetType: 'faq_entry',
        targetId: id,
        details: updates,
        ipAddress: (req as any).hashedIp,
      });

      res.json(updated);
    } catch (error) {
      console.error('Error updating FAQ entry:', error);
      res.status(500).json({ message: 'Internal server error' });
    }
  });
}
