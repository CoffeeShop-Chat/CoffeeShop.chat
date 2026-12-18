import rateLimit from 'express-rate-limit';
import type { Request, Response, NextFunction } from 'express';
import { storage } from './storage';

// Rate limiter for general API endpoints
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 400, // Limit each IP to 400 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

export const DEFAULT_SIGNUP_LIMIT_PER_HOUR = 5;

/**
 * Sign-up attempts allowed per hour from one address (SIGNUP_LIMIT_PER_HOUR).
 * Only a positive whole number is accepted; anything else keeps the default,
 * so a typo can neither loosen the limit nor block every sign-up.
 */
export function signupLimitPerHour(raw: string | undefined = process.env.SIGNUP_LIMIT_PER_HOUR): number {
  return readPositiveWholeNumber(raw) ?? DEFAULT_SIGNUP_LIMIT_PER_HOUR;
}

/** One line for the startup log, so an operator can see the limit in force (and a value that was ignored). */
export function signupLimitStartupLine(raw: string | undefined = process.env.SIGNUP_LIMIT_PER_HOUR): string {
  const line = `Sign-up limit: ${signupLimitPerHour(raw)} attempts per hour per address`;
  const set = (raw ?? '').trim() !== '';
  return set && readPositiveWholeNumber(raw) === null
    ? `${line} — SIGNUP_LIMIT_PER_HOUR is not a positive whole number and was IGNORED`
    : line;
}

function readPositiveWholeNumber(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : null;
}

// Stricter rate limiter for user creation (to prevent spam accounts).
// Every attempt counts, refused ones included (a taken username, a wrong
// invite code), so the limit also slows invite-code guessing.
export const createUserLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: signupLimitPerHour(), // per IP; default 5, see SIGNUP_LIMIT_PER_HOUR
  message: 'Too many accounts created from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for message sending
export const messageLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // Limit each IP to 30 messages per minute
  message: 'Too many messages sent, please slow down.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for post creation
export const postLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit each IP to 10 posts per 15 minutes
  message: 'Too many posts created, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for reporting users
export const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // Limit each IP to 10 reports per hour
  message: 'Too many reports submitted, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for sending friend requests
export const friendRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30, // Limit each IP to 30 friend requests per hour
  message: 'Too many friend requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for rating submissions
export const ratingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20, // Limit each IP to 20 ratings per hour
  message: 'Too many ratings submitted, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Stricter rate limiter for password reset requests (prevents email bombing)
export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit each IP to 3 password reset requests per hour
  message: 'Too many password reset attempts. Please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for email linking (prevents spam)
export const linkEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // Limit each user to 5 email link attempts per hour
  message: 'Too many email link attempts. Please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for magic link requests (prevents email bombing)
export const magicLinkLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // Limit each IP to 5 magic link requests per hour
  message: 'Too many magic link requests. Please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for login attempts (prevents brute force)
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit each IP to 10 login attempts per 15 minutes
  message: 'Too many login attempts. Please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for duel actions (create/answer/rematch)
export const duelLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: 'Too many duel requests, please slow down.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for invite code validation (prevents brute-force enumeration)
export const inviteValidateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please slow down." },
});

// Rate limiter for the "am I near the venue?" pre-check. The endpoint is a
// yes/no oracle on the venue's position, so keep probing slow.
export const joinCheckLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please slow down." },
});

export const DEFAULT_INVITE_REQUEST_LIMIT_PER_HOUR = 20;

/**
 * Invite requests allowed per hour from one address (INVITE_REQUEST_LIMIT_PER_HOUR).
 * Mobile networks put many people behind one address, so 3 an hour turned real
 * visitors away once ads send traffic; 20 still keeps a single script from
 * flooding the review queue. Same parsing rules as SIGNUP_LIMIT_PER_HOUR.
 */
export function inviteRequestLimitPerHour(
  raw: string | undefined = process.env.INVITE_REQUEST_LIMIT_PER_HOUR,
): number {
  return readPositiveWholeNumber(raw) ?? DEFAULT_INVITE_REQUEST_LIMIT_PER_HOUR;
}

/** Startup log line for the invite-request limit, flagging a value that was ignored. */
export function inviteRequestLimitStartupLine(
  raw: string | undefined = process.env.INVITE_REQUEST_LIMIT_PER_HOUR,
): string {
  const line = `Invite-request limit: ${inviteRequestLimitPerHour(raw)} requests per hour per address`;
  const set = (raw ?? '').trim() !== '';
  return set && readPositiveWholeNumber(raw) === null
    ? `${line} — INVITE_REQUEST_LIMIT_PER_HOUR is not a positive whole number and was IGNORED`
    : line;
}

// Rate limiter for public invite requests (unauthenticated, writes a row).
// skipFailedRequests: any failed response (4xx/5xx — no row written) doesn't consume
// the budget; only a generic-200 submission counts, so retrying a typo isn't punished.
export const inviteRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: inviteRequestLimitPerHour(), // per IP; default 20, see INVITE_REQUEST_LIMIT_PER_HOUR
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  message: { message: "Too many requests. Please try again later." },
});

// Input validation helpers
export function validateCoordinates(lat: any, lng: any): boolean {
  // Security: Ensure coordinates are numbers, not strings that can be parsed
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return false;
  }

  // Check for NaN
  if (isNaN(lat) || isNaN(lng)) {
    return false;
  }

  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function sanitizeUsername(username: string): string {
  // Remove any non-alphanumeric characters except underscores and hyphens
  // Limit to 15 characters
  return username
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .substring(0, 15);
}

export function validateUsername(username: string): boolean {
  // Username must be 3-15 characters, alphanumeric with underscores and hyphens
  const usernameRegex = /^[a-zA-Z0-9_-]{3,15}$/;
  return usernameRegex.test(username);
}

export function sanitizeText(text: string, maxLength: number = 1000): string {
  // Defense-in-depth for stored plain-text fields (messages, posts, bios). The
  // primary XSS protection is that the client renders this content as plain text
  // (no dangerouslySetInnerHTML / raw-HTML markdown). We additionally strip:
  //  - angle brackets, to prevent HTML injection if rendering ever changes
  //  - C0 control characters (keeping tab/newline/CR), DEL, and the BOM, to block
  //    null-byte tricks and stray control characters.
  // NOTE: zero-width joiners (U+200C/U+200D) are deliberately PRESERVED -- they are
  // load-bearing in emoji sequences and Indic/Bengali conjuncts, so stripping them
  // would corrupt legitimate user text.
  return text
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]/g, "")
    // Unicode bidi override/embedding/isolate controls (U+202A..U+202E, U+2066..U+2069):
    // trojan-source / display-spoofing vectors, never needed in this plain text, and NOT
    // used by Bengali/Indic rendering (which relies on the ZWJ/ZWNJ preserved above).
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
    .substring(0, maxLength)
    .trim();
}

export function validateTextLength(text: string, minLength: number, maxLength: number): boolean {
  const length = text.trim().length;
  return length >= minLength && length <= maxLength;
}

// CSRF token validation (PostgreSQL-backed, replaces in-memory Map)
export async function generateCsrfToken(userId: string): Promise<string> {
  return storage.generateCsrfToken(userId);
}

export async function validateCsrfToken(userId: string, token: string): Promise<boolean> {
  return storage.validateCsrfToken(userId, token);
}

// CSRF middleware for state-changing operations
export async function csrfProtection(req: Request, res: Response, next: NextFunction) {
  // Skip CSRF for safe methods
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  // Support both regular users and admin users
  const user = (req as any).user;
  const admin = (req as any).admin;
  // Use admin.userId since CSRF tokens table references users table
  const authenticatedId = user?.id || admin?.userId;

  if (!authenticatedId) {
    return res.status(401).json({ message: 'Unauthorized' });
  }

  const csrfToken = req.headers['x-csrf-token'] as string;

  if (!csrfToken) {
    return res.status(403).json({ message: 'Invalid CSRF token' });
  }

  const isValid = await validateCsrfToken(authenticatedId, csrfToken);
  if (!isValid) {
    return res.status(403).json({ message: 'Invalid CSRF token' });
  }

  next();
}

// WebSocket message rate limiting (PostgreSQL-backed, replaces in-memory Map)
export async function checkWebSocketRateLimit(userId: string): Promise<boolean> {
  const limit = 30; // 30 messages per minute
  const windowMs = 60 * 1000; // 1 minute
  const key = `ws:${userId}`;

  return storage.checkRateLimit(key, limit, windowMs);
}

// Ban check middleware - prevents banned users from accessing the platform
export async function checkIfBanned(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;

  if (!user || !user.id) {
    return next(); // Not authenticated, let auth middleware handle it
  }

  const ban = await storage.getActiveBan(user.id);

  if (ban) {
    // Construct ban message
    let message = 'Your account has been banned';

    if (ban.reason) {
      message += `: ${ban.reason}`;
    }

    if (ban.expiresAt) {
      const expiresDate = new Date(ban.expiresAt);
      message += `. Ban expires: ${expiresDate.toLocaleString()}`;
    } else {
      message += '. This is a permanent ban.';
    }

    return res.status(403).json({
      message,
      banned: true,
      banReason: ban.reason,
      expiresAt: ban.expiresAt
    });
  }

  next();
}
