import express, { type Express, type Request, Response, NextFunction } from "express";
import type { Server } from "http";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import cookieParser from "cookie-parser";
import crypto from "crypto";
import * as Sentry from "@sentry/node";
import { registerRoutes } from "./routes";
import { log } from "./vite";
import { ipPseudonymizationMiddleware } from "./ipPseudonymization";
import { appBuildHeader } from "./appBuild";
import { resolveTurnstile, TURNSTILE_ORIGIN } from "./turnstile";

// CORS configuration - only applied to API routes
// Build allowed origins from environment variable with sensible defaults
export const runtimeOrigins = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean)
);

// Add localhost only outside production. A localhost origin in the prod allow-list
// (with credentials:true) is needless attack surface. (audit B6)
if (process.env.NODE_ENV !== 'production') {
  runtimeOrigins.add('http://localhost:5000');
  runtimeOrigins.add('http://127.0.0.1:5000');
}

// NOTE: the former hardcoded Replit origins (REPL_SLUG block + geo-whisper-monami.replit.app)
// were removed (audit B6) — a stale/reclaimable third-party origin must not sit in a
// credentialed CORS allow-list. Production origins come from ALLOWED_ORIGINS + the
// canonical domain below.

// Add custom domain
runtimeOrigins.add('https://coffeeshop.chat');
runtimeOrigins.add('https://www.coffeeshop.chat');

// Hosts that the HTTPS redirect is allowed to send users to, derived from the CORS
// origin allow-list (host[:port], lower-cased). Reflecting the raw, client-supplied
// Host header would be an open-redirect vector (Semgrep: tainted-redirect-express).
export const allowedRedirectHosts = new Set(
  Array.from(runtimeOrigins)
    .map(origin => {
      try {
        return new URL(origin).host.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean)
);

// Canonical host used when an incoming Host header is not on the allow-list.
export const canonicalHost = (process.env.CANONICAL_HOST || 'coffeeshop.chat').toLowerCase();

// Production uses a per-request nonce. Vite serves its own HMR and React
// refresh inline scripts, so 'unsafe-inline' must stay. Per the CSP spec a nonce
// makes 'unsafe-inline' inert, so the two are mutually exclusive by env. (F-M07)
function scriptNonce(nonce: string) {
  return `'nonce-${nonce}'`;
}

/** Cloudflare's sign-up check, named in the policy only while it is switched on. */
function turnstileSource(): string[] {
  return resolveTurnstile().status === "on" ? [TURNSTILE_ORIGIN] : [];
}

export function buildScriptSrc(nonce: string, isProd: boolean): string[] {
  return [
    "'self'",
    isProd ? scriptNonce(nonce) : "'unsafe-inline'",
    // Google Analytics 4 (founder decision 2026-12-16; see client/index.html).
    "https://www.googletagmanager.com",
    "https://www.google-analytics.com",
    ...turnstileSource(),
  ];
}

export async function createApp(): Promise<{ app: Express; server: Server }> {
  const app = express();

  // Trust proxy - required for proper IP address handling behind reverse proxies
  app.set('trust proxy', 1);

  // IP Pseudonymization middleware - GDPR compliance
  // Hashes client IP addresses before they reach logging or other handlers
  // Must run early, after trust proxy is set
  app.use(ipPseudonymizationMiddleware);
  // Names the web build being served on API replies, so stale admin pages reload (server/appBuild.ts).
  app.use(appBuildHeader);

  // Enable gzip/brotli compression for all responses
  // This significantly reduces payload size (typically 70-90% for text assets)
  app.use(compression({
    filter: (req, res) => {
      if (req.headers['x-no-compression']) {
        return false;
      }
      return compression.filter(req, res);
    },
    level: 6, // Balance between compression speed and ratio
  }));

  // HTTPS redirect for production (enabled by default, can be disabled with DISABLE_HTTPS_REDIRECT=true)
  if (process.env.NODE_ENV === 'production' && process.env.DISABLE_HTTPS_REDIRECT !== 'true') {
    app.use((req, res, next) => {
      if (req.header('x-forwarded-proto') !== 'https') {
        // Never reflect the raw Host header (open-redirect guard). Only preserve it
        // when it is on the allow-list; otherwise fall back to the canonical host.
        const requestedHost = (req.header('host') || '').toLowerCase();
        const host = allowedRedirectHosts.has(requestedHost) ? requestedHost : canonicalHost;
        res.redirect(301, `https://${host}${req.url}`);
      } else {
        next();
      }
    });
  }

  // CORS middleware - will be applied only to /api routes
  const corsMiddleware = cors({
    origin: (origin, callback) => {
      // In development, allow all origins including no-origin
      if (process.env.NODE_ENV === 'development') {
        return callback(null, true);
      }

      // Allow requests without Origin header (same-origin requests from browsers)
      // Browsers often omit the Origin header for same-origin requests (e.g., coffeeshop.chat → coffeeshop.chat/api)
      // These are safe and should be allowed
      if (!origin) {
        return callback(null, true);
      }

      // When Origin IS present, validate it against the whitelist
      if (runtimeOrigins.has(origin)) {
        return callback(null, true);
      }

      // Log rejected origins for debugging
      console.warn('CORS: Rejected origin:', origin, 'Allowed:', Array.from(runtimeOrigins));
      callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    exposedHeaders: ['X-CSRF-Token']
  });

  // CSP Nonce Middleware - Generate unique nonce per request for Content Security Policy
  // This provides defense-in-depth against XSS attacks by allowing only scripts/styles with the nonce to execute
  app.use((req: Request, res: Response, next: NextFunction) => {
    // Generate cryptographically secure random nonce (16 bytes = 128 bits of entropy)
    const nonce = crypto.randomBytes(16).toString('base64');

    // Store nonce in res.locals for access in Helmet CSP and HTML template injection
    res.locals.nonce = nonce;

    next();
  });

  // Request correlation: assign (or honor a caller-supplied) request id, echo it,
  // and stash it for the loggers.
  app.use((req: Request, res: Response, next: NextFunction) => {
    // Only honor a caller-supplied id if it's a safe token (blocks control chars,
    // oversized values, and log/header injection); otherwise generate one.
    const incoming = req.headers["x-request-id"];
    const valid =
      typeof incoming === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(incoming) ? incoming : null;
    const requestId = valid || crypto.randomBytes(4).toString("hex");
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });

  // Normalize the policy once per app. Helmet resolves the nonce per response.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: process.env.NODE_ENV === 'production'
          ? ["'self'", (_req, res) => scriptNonce((res as Response).locals.nonce), "https://www.googletagmanager.com", "https://www.google-analytics.com", ...turnstileSource()]
          : buildScriptSrc('', false),
        styleSrc: [
          "'self'",
          // Allow inline styles for React components and UI libraries (Radix UI, etc.)
          // Inline styles are necessary for dynamic positioning, animations, and theming
          // Security note: inline styles cannot execute code, so this is safe
          // IMPORTANT: We use 'unsafe-inline' for styles (not nonce) because:
          // 1. CSS cannot execute arbitrary code (safe by design)
          // 2. React/libraries heavily use inline styles for dynamic theming
          // 3. CSP spec ignores 'unsafe-inline' when nonce is present, so we omit nonce for styles
          "'unsafe-inline'"
        ],
        imgSrc: ["'self'", "data:", "https:", "https://api.dicebear.com"],
        connectSrc: [
          "'self'",
          "wss:",
          "ws:",
          "https://*.google-analytics.com",
          "https://*.analytics.google.com",
        ],
        fontSrc: [
          "'self'"  // our own copies only (client/src/fonts.css)
        ],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: turnstileSource().length ? turnstileSource() : ["'none'"],
        // Force https for subresources in production only. In dev the server is
        // plain http, so upgrading (helmet's default) makes scripts fail over a
        // LAN IP (https://<ip> → SSL error → blank page). null removes the default.
        upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
    // HSTS only when actually served over https (production). Sending it in dev
    // over http is ignored by browsers and would pin https if dev ever used TLS.
    hsts: process.env.NODE_ENV === 'production'
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    referrerPolicy: {
      policy: 'strict-origin-when-cross-origin' // Prevent referrer leakage to third parties
    },
    crossOriginEmbedderPolicy: false, // Required for some third-party resources
  }));

  // Apply CORS middleware only to /api routes
  // This allows static files to bypass CORS entirely
  app.use('/api', corsMiddleware);

  // Cookie parser for httpOnly session cookies (XSS-safe authentication)
  app.use(cookieParser());

  app.use(express.json({ limit: '10mb' })); // Add size limit to prevent payload attacks
  app.use(express.urlencoded({ extended: false, limit: '10mb' }));

  app.use((req, res, next) => {
    const start = Date.now();
    const path = req.path;
    let capturedJsonResponse: Record<string, any> | undefined = undefined;

    const originalResJson = res.json;
    res.json = function (bodyJson, ...args) {
      capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };

    res.on("finish", () => {
      const duration = Date.now() - start;
      if (path.startsWith("/api")) {
        let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;

        // Keep chat, report evidence and staff data out of development logs too.
        const privatePath = /^\/api\/(?:admin|messages|reports|age-verification|ban-appeal|csrf-token)(?:\/|$)/.test(path);
        if (process.env.NODE_ENV !== 'production' && !privatePath && capturedJsonResponse) {
          logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
        }

        if (logLine.length > 80) {
          logLine = logLine.slice(0, 79) + "…";
        }

        logLine += ` [rid=${res.locals.requestId}]`;

        log(logLine);
      }
    });

    next();
  });

  const server = await registerRoutes(app);

  // Unknown /api/* paths must not fall through to the SPA catch-all (which would
  // serve index.html as a 200) — return a JSON 404 instead. Registered after all
  // real API routes and before the static/Vite catch-all in server/index.ts. (F-M17)
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ message: 'Not found' });
  });

  // Forward unhandled errors to Sentry (no-op if Sentry wasn't initialized, e.g. tests).
  if (process.env.SENTRY_DSN) {
    Sentry.setupExpressErrorHandler(app);
  }

  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;

    // Log error details - sanitized in production to prevent sensitive data leaks
    if (process.env.NODE_ENV === 'production') {
      // Production: Only log essential information
      console.error(`ERROR: ${req.method} ${req.url} - Status ${status} - ${err.message || 'Unknown error'}`);
    } else {
      // Development: Full error details for debugging
      console.error('=== ERROR ===');
      console.error('URL:', req.url);
      console.error('Method:', req.method);
      console.error('Status:', status);
      console.error('Error:', err);
      console.error('Stack:', err.stack);
      console.error('=============');
    }

    // Don't expose internal error details in production
    const message = process.env.NODE_ENV === 'production' && status === 500
      ? 'Internal Server Error'
      : (err.message || 'Internal Server Error');

    res.status(status).json({ message });
  });

  return { app, server };
}
