import { blockedCategory, recordBlock } from "./lockdownIncidents";
import { permittedDuringLockdown } from "./lockdownPolicy";
import {recordAdminRequest} from "./adminSessionSecurity";
import { effectivePermissions, type Permission } from "@shared/adminPermissions";
import type { Request, Response, NextFunction } from 'express';
import { storage } from './storage';
import { logSecurityEvent, SecurityEvent } from './logger';
import type { AdminRole } from '@shared/schema';

// Extend Express Request to include admin info
declare module 'express' {
  interface Request {
    user?: any;
    admin?: {
      id: string;
      userId: string;
      role: AdminRole;
      permissions: Permission[];
    };
  }
}

/**
 * Check if a user is an admin
 * @param userId - User ID to check
 * @returns Admin info if user is admin, null otherwise
 */
export async function isUserAdmin(userId: string): Promise<{ id: string; userId: string; role: AdminRole } | null> {
  try {
    const admin = await storage.getAdminByUserId(userId);
    if (!admin || admin.suspendedAt) return null;

    return {
      id: admin.id,
      userId: admin.userId,
      role: admin.role as AdminRole,
    };
  } catch (error) {
    console.error('Error checking admin status:', error);
    return null;
  }
}

/**
 * Middleware to require admin authentication
 * Uses admin session tokens (NOT regular user sessions)
 */
export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const token = (req as any).cookies?.adminSessionToken;

  if (!token) {
    logSecurityEvent({
      event: SecurityEvent.AUTH_FAILURE,
      ipAddress: (req as any).hashedIp,
      additionalData: { reason: 'no_admin_session_token', endpoint: req.path }
    });

    return res.status(401).json({ message: 'Admin authentication required' });
  }

  // Get admin session
  const result = await storage.getAdminSession(token);

  if (!result) {
    // Clear invalid cookie
    res.clearCookie('adminSessionToken');

    logSecurityEvent({
      event: SecurityEvent.AUTH_FAILURE,
      ipAddress: (req as any).hashedIp,
      additionalData: { reason: 'invalid_admin_session_token', endpoint: req.path }
    });

    return res.status(401).json({ message: 'Invalid or expired admin session' });
  }

  // Password accepted but the second sign-in step not done yet: nothing in the
  // panel opens with the password alone. See server/adminTwoStepRoutes.ts.
  if (!result.session.secondStepAt) {
    return res.status(401).json({ message: 'Finish signing in first.', code: 'SECOND_STEP_REQUIRED' });
  }

  if (result.lockdown && !permittedDuringLockdown(req)) {
    await recordBlock(result.lockdown, blockedCategory(req));
    return res.status(423).json({
      code: "ADMIN_LOCKDOWN",
      message: "Emergency lockdown is active. This operation is temporarily frozen.",
    });
  }
  await recordAdminRequest(result.session);

  // Attach admin info to request
  req.admin = {
    id: result.admin.id,
    userId: result.admin.userId,
    role: result.admin.role as AdminRole,
    permissions: effectivePermissions(result.admin.role,result.admin.permissions,result.temporary.map(t=>t.permission)),
  };

  next();
}

// Evaluated from the current database row on every fully signed-in request.
export function requireAccess(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction) => requireAdmin(req, res, () => {
    if (req.admin?.permissions.includes(permission)) return next();
    return res.status(403).json({
      message: "This tool is outside your moderator permissions.",
      code: "PERMISSION_REQUIRED",
    });
  });
}

/**
 * Middleware to require specific admin role
 * @param requiredRole - Required admin role (super_admin or moderator)
 */
export function requireRole(requiredRole: AdminRole) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const admin = req.admin;

    if (!admin) {
      return res.status(403).json({ message: 'Admin access required' });
    }

    // Super admins can do everything
    if (admin.role === 'super_admin') {
      return next();
    }

    // Check if role matches
    if (admin.role !== requiredRole) {
      const user = (req as any).user;

      logSecurityEvent({
        event: SecurityEvent.AUTH_FAILURE,
        userId: user?.id,
        ipAddress: (req as any).hashedIp,
        additionalData: {
          reason: 'insufficient_permissions',
          requiredRole,
          userRole: admin.role,
          endpoint: req.path
        }
      });

      return res.status(403).json({
        message: 'Insufficient permissions',
        requiredRole,
        yourRole: admin.role
      });
    }

    next();
  };
}

/**
 * Middleware to check if user is banned
 * Should be used early in the auth chain
 */
export async function checkIfBanned(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;

  if (!user) {
    return next(); // Not authenticated yet, let other middleware handle it
  }

  const ban = await storage.getActiveBan(user.id);

  if (ban) {
    logSecurityEvent({
      event: SecurityEvent.AUTH_FAILURE,
      userId: user.id,
      ipAddress: (req as any).hashedIp,
      additionalData: {
        reason: 'user_banned',
        banReason: ban.reason,
        expiresAt: ban.expiresAt
      }
    });

    return res.status(403).json({
      message: 'Your account has been banned',
      reason: ban.reason,
      expiresAt: ban.expiresAt,
      isPermanent: !ban.expiresAt
    });
  }

  next();
}
