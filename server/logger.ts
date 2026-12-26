import { isIP } from 'node:net';
import winston from 'winston';
import path from 'path';

const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.json()
);

// Application logger for general application events
export const appLogger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: logFormat,
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});

// Security logger for security-related events
// Logs authentication, authorization, rate limiting, and moderation events
export const securityLogger = winston.createLogger({
  level: 'info',
  format: logFormat,
  defaultMeta: { service: 'security' },
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.printf(({ timestamp, level, message, ...meta }) => {
          return `${timestamp} [SECURITY] ${level}: ${message} ${Object.keys(meta).length ? JSON.stringify(meta) : ''}`;
        })
      )
    })
  ]
});

// Security event types for structured logging
export enum SecurityEvent {
  // Authentication events
  SESSION_CREATED = 'SESSION_CREATED',
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  SESSION_DELETED = 'SESSION_DELETED',
  AUTH_FAILURE = 'AUTH_FAILURE',

  // Rate limiting events
  RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED',

  // Moderation events
  USER_REPORTED = 'USER_REPORTED',
  USER_RATED = 'USER_RATED',
  USER_IGNORED = 'USER_IGNORED',

  // User lifecycle
  USER_CREATED = 'USER_CREATED',
  USER_UPDATED = 'USER_UPDATED',

  // Admin events
  ADMIN_LOGIN = 'ADMIN_LOGIN',
  ADMIN_ACTION = 'ADMIN_ACTION',
  USER_BANNED = 'USER_BANNED',
  USER_UNBANNED = 'USER_UNBANNED',
  USER_DELETED = 'USER_DELETED',
  POST_DELETED = 'POST_DELETED',
  REPORT_REVIEWED = 'REPORT_REVIEWED',
  REPORT_DISMISSED = 'REPORT_DISMISSED',
}

interface SecurityLogContext {
  event: SecurityEvent;
  userId?: string;
  sessionId?: string;
  requestId?: string;
  ipAddress?: string;
  targetUserId?: string;
  additionalData?: Record<string, any>;
}

/**
 * Render a caught DB/unknown error into a PII-safe string for logging.
 * drizzle-orm wraps every query failure in DrizzleQueryError, whose `message`
 * embeds the failed SQL AND its bind params — for email-keyed queries that is
 * raw PII. Its `cause` is the underlying driver error, whose message carries
 * no params. Use this instead of logging the error object in any catch block
 * whose queries take PII (emails, tokens, message content) as parameters.
 */
export function safeDbError(error: unknown): string {
  const name = error instanceof Error && error.name ? error.name : 'UnknownError';
  const cause = (error as { cause?: unknown } | null)?.cause;
  return cause instanceof Error && cause.message ? `${name}: ${cause.message}` : name;
}

/** Strip secrets and mask session identifiers before a security event is logged. */
export function sanitizeSecurityMetadata(metadata: Record<string, any>): Record<string, any> {
  const sanitized = { ...metadata };
  delete (sanitized as any).password;
  delete (sanitized as any).token;
  // Never log a full session token/id (it is a bearer credential). Keep a short
  // prefix for correlation only.
  if (typeof sanitized.sessionId === 'string' && sanitized.sessionId.length > 8) {
    sanitized.sessionId = sanitized.sessionId.slice(0, 8) + '…';
  }
  // Callers pass a hash. POST /api/ratings passed the address itself until
  // 2026-12-26, so a readable address is dropped here whatever the caller does.
  if (typeof sanitized.ipAddress === 'string' && isIP(sanitized.ipAddress.trim().split('%')[0])) {
    sanitized.ipAddress = '[address removed: not hashed]';
  }
  return sanitized;
}

// Note: IP addresses should be pre-hashed by middleware before reaching this function
// The ipPseudonymization middleware handles normalization and GDPR-compliant hashing
export function logSecurityEvent(context: SecurityLogContext): void {
  const { event, ...metadata } = context;
  const sanitizedMetadata = sanitizeSecurityMetadata(metadata);
  // IP addresses should already be hashed by ipPseudonymization middleware
  // No additional processing needed here
  securityLogger.info(event, sanitizedMetadata);
}

// Production: Add file transport for persistent security logs
if (process.env.NODE_ENV === 'production') {
  const securityLogPath = path.join(process.cwd(), 'logs', 'security.log');
  
  securityLogger.add(new winston.transports.File({
    filename: securityLogPath,
    maxsize: 10485760, // 10MB
    maxFiles: 5,
    tailable: true
  }));
  
  appLogger.add(new winston.transports.File({
    filename: path.join(process.cwd(), 'logs', 'app.log'),
    maxsize: 10485760, // 10MB
    maxFiles: 5,
    tailable: true
  }));
}
