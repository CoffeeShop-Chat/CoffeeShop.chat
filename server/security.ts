import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { storage } from './storage';
import { isNewAccount } from './newAccount';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';

/**
 * How many times an account's limit one IP address may use in total.
 * Signed-in limits are counted per account, because a café's Wi-Fi puts
 * everyone behind one IP: per-IP limits let the whole café play about one duel
 * a minute (5-user test, 2026-12-16). The per-IP backstop stops one person
 * from multiplying their limit with many accounts.
 */
export const SHARED_NETWORK_FACTOR = 50;
// One low-volume request per established account can use this separate,
// finite pool on a carrier address. All subsequent requests share the usual
// ceiling. Fresh signups, unknown ages and public traffic never qualify.
export const CARRIER_FIRST_REQUESTS = 2000;

/** The signed-in account when the session is known, otherwise the IP address. */
export function accountOrIpKey(req: Request): string {
  const id = (req as any).user?.id;
  return id ? `user:${id}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
}

/**
 * A limit of `max` per account (per IP when there is no session), plus a per-IP
 * backstop of `max × SHARED_NETWORK_FACTOR`. Use it on routes after
 * authenticateSession; on a route without a session both count per IP, so
 * `max` applies as before.
 */
export function perAccountLimiter(opts: { windowMs: number; max: number; message: string; firstRequestPool?: boolean }): RequestHandler {
  const common = { windowMs: opts.windowMs, message: opts.message, standardHeaders: true, legacyHeaders: false } as const;
  const perAccount = rateLimit({ ...common, max: opts.max, keyGenerator: accountOrIpKey });
  const perNetwork = rateLimit({ ...common, max: opts.max * SHARED_NETWORK_FACTOR });
  const firstRequests = opts.firstRequestPool ? rateLimit({
    ...common, max: CARRIER_FIRST_REQUESTS,
    // If this pool fills early, try the normal network budget instead.
    handler: (req, res, next) => {
      res.removeHeader("Retry-After");
      return perNetwork(req, res, next);
    },
  }) : null;
  // One middleware (not an array) so route handlers keep their inferred types.
  return (req, res, next) => {
    // An already-throttled account should not exhaust everyone else's budget.
    perAccount(req, res, (err?: unknown) => {
      if (err) return next(err);
      const { user, rateLimit: account } = req as Request & {
        user?: { id: string; createdAt: Date }; rateLimit?: { used: number };
      };
      if (firstRequests && account?.used === 1 && user?.id &&
          user.createdAt instanceof Date && Number.isFinite(user.createdAt.getTime()) && !isNewAccount(user)) {
        return firstRequests(req, res, next);
      }
      return perNetwork(req, res, next);
    });
  };
}

// Separate short windows for the waiting page and costly authentication
// requests. An overloaded landing page must not consume the login budget.
const burstWindow = { windowMs: 60_000, standardHeaders: true, legacyHeaders: false } as const;
export const landingLimiter = rateLimit({ ...burstWindow, max: 300 });
export const loginBurstLimiter = rateLimit({ ...burstWindow, max: 40 });
// GET /api/signup/status is polled every 30 s by everyone on a sign-up
// screen, and one carrier address can carry hundreds of them. Its own budget,
// so those polls neither run out after a handful of visitors nor draw on the
// general API budget of signed-in people behind the same address.
export const signupStatusLimiter = rateLimit({ ...burstWindow, max: 60 * SHARED_NETWORK_FACTOR });
export const verificationBurstLimiter = rateLimit({ ...burstWindow, max: 40 });
export const resetBurstLimiter = rateLimit({ ...burstWindow, max: 40 });

// Bound the combined volume of authenticated question reveals and answers.
// Answers also retain their existing per-account action limit.
export const duelProofLimiter = rateLimit({
  ...burstWindow, max: 60, keyGenerator: accountOrIpKey,
  message: 'Too many duel requests, please slow down.',
});
export const duelProofNetworkLimiter = rateLimit({
  ...burstWindow, max: 60 * SHARED_NETWORK_FACTOR,
  message: 'Too many duel requests, please slow down.',
});

// General API endpoints: 400 per 15 minutes per account.
export const apiLimiter = perAccountLimiter({
  windowMs: 15 * 60 * 1000,
  max: 400,
  message: 'Too many requests, please try again later.',
});

export const DEFAULT_SIGNUP_LIMIT_PER_HOUR = 50;

// Short-lived, path-scoped retry budget. No fingerprint or permanent ID.
// Clients can discard cookies, so retain an independent network ceiling.
const hour = 60 * 60 * 1000;
export const signupClientLimiter = rateLimit({
  windowMs: hour,
  max: 5,
  keyGenerator(req, res) {
    const id = req.cookies?.signupBudget;
    if (typeof id === "string" && /^[a-f0-9-]{36}$/.test(id)) {
      res.locals.signupBudget = id;
      return id;
    }
    const fresh = randomUUID();
    res.locals.signupBudget = fresh;
    res.cookie("signupBudget", fresh, {
      httpOnly: true, secure: process.env.NODE_ENV === "production" || !!process.env.HTTPS_ENABLED,
      sameSite: "strict", path: "/api/users/anonymous", maxAge: hour,
    });
    return fresh;
  },
  message: "Too many sign-up attempts. Please try again later.",
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Sign-up attempts allowed per hour from one address (SIGNUP_LIMIT_PER_HOUR).
 * Only a positive whole number is accepted; anything else keeps the default,
 * so a typo can neither loosen the limit nor block every sign-up.
 */
export function signupLimitPerHour(raw: string | undefined = process.env.SIGNUP_LIMIT_PER_HOUR): number {
  return readSignupLimit(raw) ?? DEFAULT_SIGNUP_LIMIT_PER_HOUR;
}

/** One line for the startup log, so an operator can see the limit in force (and a value that was ignored). */
export function signupLimitStartupLine(raw: string | undefined = process.env.SIGNUP_LIMIT_PER_HOUR): string {
  const line = `Sign-up limit: ${signupLimitPerHour(raw)} attempts per hour per address`;
  const set = (raw ?? '').trim() !== '';
  return set && readSignupLimit(raw) === null
    ? `${line} — SIGNUP_LIMIT_PER_HOUR is not a positive whole number and was IGNORED`
    : line;
}

function readSignupLimit(raw: string | undefined): number | null {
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
  max: signupLimitPerHour(), // per IP; default 50, see SIGNUP_LIMIT_PER_HOUR
  // JSON with a code, so clients can tell "this network address is at its
  // limit" (often carrier NAT, not abuse) from every other refusal. The text
  // is unchanged for clients that only show the message.
  message: { code: 'SIGNUP_NETWORK_LIMIT', message: 'Too many accounts created from this IP, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for message sending
export const messageLimiter = perAccountLimiter({
  firstRequestPool: true,
  windowMs: 1 * 60 * 1000,
  max: 30, // per account; see perAccountLimiter
  message: 'Too many messages sent, please slow down.',
});

// Rate limiter for post creation
export const postLimiter = perAccountLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10, // per account; see perAccountLimiter
  message: 'Too many posts created, please try again later.',
});

// Rate limiter for comments: one account should not be able to carpet the
// feed with spam comments under the general 400/15min API budget.
export const commentLimiter = perAccountLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20, // per account; see perAccountLimiter
  message: 'Too many comments, please slow down.',
});

// Rate limiter for likes and unlikes together (each like can notify the author).
export const likeLimiter = perAccountLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60, // per account; see perAccountLimiter
  message: 'Too many likes, please slow down.',
});

/** A feed's `?limit=`: a whole number from 1 to 100; anything else means 100. */
export function feedPageSize(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 100;
  return Math.min(Math.floor(n), 100);
}

// Rate limiter for reporting users
export const reportLimiter = perAccountLimiter({
  firstRequestPool: true,
  windowMs: 60 * 60 * 1000,
  max: 10, // per account; see perAccountLimiter
  message: 'Too many reports submitted, please try again later.',
});

// Rate limiter for sending friend requests
export const friendRequestLimiter = perAccountLimiter({
  windowMs: 60 * 60 * 1000,
  max: 30, // per account; see perAccountLimiter
  message: 'Too many friend requests, please try again later.',
});

// Rate limiter for rating submissions
export const ratingLimiter = perAccountLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20, // per account; see perAccountLimiter
  message: 'Too many ratings submitted, please try again later.',
});

// Apply small budgets per destination, including nonexistent accounts.
// Use a process-local pseudonym instead of retaining email addresses.
// A network backstop bounds requests spread across many destinations.
const limitKey = randomBytes(32);
function publicAuthLimit(max: number, windowMs: number, message: string): RequestHandler {
  const common = { windowMs, message, standardHeaders: true, legacyHeaders: false };
  const network = rateLimit({ ...common, max: max * 10 });
  const target = rateLimit({
    ...common, max,
    keyGenerator(req) {
      const email = req.body?.email;
      if (typeof email !== "string" || !email.trim()) return `ip:${ipKeyGenerator(req.ip ?? "")}`;
      return createHmac("sha256", limitKey).update(email.trim().toLowerCase()).digest("hex");
    },
  });
  return (req, res, next) => {
    network(req, res, (err?: unknown) => (err ? next(err) : target(req, res, next)));
  };
}

export const userLoginLimit = publicAuthLimit(10, 15 * 60_000, "Too many login attempts. Please try again later.");
export const userResetLimit = publicAuthLimit(3, hour, "Too many password reset attempts. Please try again later.");
export const userMagicLinkLimit = publicAuthLimit(5, hour, "Too many magic link requests. Please try again later.");

// Admin authentication retains its independent strict IP limits.
// Stricter rate limiter for password reset requests (prevents email bombing)
export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit each IP to 3 password reset requests per hour
  message: 'Too many password reset attempts. Please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for email linking (prevents spam)
export const linkEmailLimiter = perAccountLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5, // per account; see perAccountLimiter
  message: 'Too many email link attempts. Please try again later.',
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
export const duelLimiter = perAccountLimiter({
  windowMs: 60 * 1000,
  max: 30, // per account; see perAccountLimiter
  message: 'Too many duel requests, please slow down.',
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

// Rate limiter for public invite requests (unauthenticated, writes a row — keep tight).
// skipFailedRequests: any failed response (4xx/5xx — no row written) doesn't consume
// the budget; only a generic-200 submission counts, so retrying a typo isn't punished.
export const inviteRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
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

const TAG_START = /<(?=\s*[a-zA-Z/!?])/;
const TAG_START_GLOBAL = new RegExp(TAG_START.source, "g");

export function sanitizeText(text: string, maxLength: number = 1000): string {
  // Defense-in-depth for stored plain-text fields (messages, posts, bios). The
  // primary XSS protection is that the client renders this content as plain text
  // (no dangerouslySetInnerHTML / raw-HTML markdown). We additionally strip:
  //  - a "<" that starts something tag-like ("<" + optional spaces + a letter,
  //    "/", "!" or "?"), to prevent HTML injection if rendering ever changes.
  //    Lone brackets stay: "<3", "x > 5" and "U1->U2" are ordinary text (every
  //    < and > used to be deleted; 5-user test, 2026-12-16). Repeated until
  //    stable, so removing one "<" cannot leave another tag behind ("<<b>").
  //  - C0 control characters (keeping tab/newline/CR), DEL, and the BOM, to block
  //    null-byte tricks and stray control characters.
  // NOTE: zero-width joiners (U+200C/U+200D) are deliberately PRESERVED -- they are
  // load-bearing in emoji sequences and Indic/Bengali conjuncts, so stripping them
  // would corrupt legitimate user text.
  let out = text;
  while (TAG_START.test(out)) out = out.replace(TAG_START_GLOBAL, "");
  return out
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

// Match the credential precedence of authenticateSession and authenticateUser.
export function sessionCredential(req: Request): string | undefined {
  return req.cookies?.sessionToken || req.headers.authorization?.replace("Bearer ", "");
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
    return res.status(403).json({ code: 'CSRF_INVALID', message: 'Invalid CSRF token' });
  }

  const session = user ? sessionCredential(req) : undefined;
  const isValid = (!user || !!session) &&
    await storage.validateCsrfToken(authenticatedId, csrfToken, session);
  if (!isValid) {
    return res.status(403).json({ code: 'CSRF_INVALID', message: 'Invalid CSRF token' });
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
