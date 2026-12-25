// Must be first: initializes Sentry (and loads .env) before any other module.
import "./instrument";

import { installGlobalErrorHandlers } from "./globalErrorHandlers";
installGlobalErrorHandlers();

import { staticFiles, compilePage } from "./staticServing";
import path from "path";
import fs from "fs";
import { adminPanelStartupLine, isAdminPanelRequest, withAdminPanelPath } from "./adminPanelPath";
import { createApp } from "./app";
import { closeAllWebSockets } from "./routes";
import { setupVite, log } from "./vite";
import { reviewTravelTrivia } from "./migrations/reviewTravelTrivia";
import { initializeTriviabot } from "./initializeTriviabot";
import { initializeSupportbot } from "./initializeSupportbot";
import { initializeDuelBot } from "./initializeDuelBot";
import { initAttestation } from "./attestation";
import { db } from "./db";
import { triviaGameSessions } from "@shared/schema";
import { SESSION_IDLE_MS } from "./triviaConfig";
import { eq, lt, and } from "drizzle-orm";

// esbuild bundles every server module into a single dist/index.js, so a
// migration's standalone-CLI guard (`import.meta.url === file://${process.argv[1]}`)
// evaluates TRUE inside the bundle — it would self-run and process.exit() the
// server at startup. This sentinel marks "embedded in the server entry, not run
// directly"; the guards below check it. Must be set before the dynamic imports.
process.env.GEOWHISPER_EMBEDDED = "1";

try {
  const { app, server } = await createApp();

  // Idempotent, self-healing schema touch-up that db:push can't apply cleanly on
  // a populated DB: rename the user_ratings unique constraints in place. No-op
  // once applied; never block startup if it fails.
  try {
    const { renameUserRatingsConstraints } = await import("./migrations/renameUserRatingsConstraints");
    await renameUserRatingsConstraints();
  } catch (error) {
    console.error("[startup] user_ratings constraint rename skipped:", error);
  }

  // Idempotent, self-healing schema touch-up that db:push can't apply cleanly on
  // a populated DB: add the moderation human-loop schema (context_type column,
  // report_evidence + moderation_actions tables). No-op once applied; never
  // block startup if it fails.
  try {
    const { addModerationSchema } = await import("./migrations/addModerationSchema");
    await addModerationSchema();
  } catch (error) {
    console.error("[startup] moderation schema migration skipped:", error);
  }

  // Do not serve reports with the old cascading FK: deleting a post could
  // silently discard the only reviewable record of the incident.
  const { preservePostReports } = await import("./migrations/preservePostReports");
  await preservePostReports();
  const { addSafetyTables } = await import("./migrations/addSafetyTables");
  await addSafetyTables();
  const { addDuelRules } = await import("./migrations/addDuelRules");
  await addDuelRules();

  // Idempotent, self-healing: create user_category_stats (trivia badges) if
  // missing and backfill it from historical duels on first application. No-op
  // once populated; never block startup if it fails.
  try {
    const { backfillCategoryStats } = await import("./migrations/backfillCategoryStats");
    await backfillCategoryStats();
  } catch (error) {
    console.error("[startup] category stats backfill skipped:", error);
  }

  // Idempotent, self-healing: add the users.bean_balance >= 0 CHECK so prod has
  // the same DB-level backstop the test DB always had. No-op once applied; never
  // block startup if it fails. (audit B9)
  try {
    const { addBeanBalanceCheck } = await import("./migrations/addBeanBalanceCheck");
    await addBeanBalanceCheck();
  } catch (error) {
    console.error("[startup] bean_balance CHECK migration skipped:", error);
  }

  // One-shot (app_migrations-gated): Null Island cleanup + post locale snapshot
  // backfill for the snapshot feed-routing model. Self-heals its columns/table;
  // never re-runs once the marker row exists; never blocks startup if it fails
  // (the marker is only written on success, so the next boot retries).
  try {
    const { backfillPostLocationSnapshot } = await import("./migrations/backfillPostLocationSnapshot");
    await backfillPostLocationSnapshot();
  } catch (error) {
    console.error("[startup] post location snapshot backfill skipped:", error);
  }

  // One-shot (app_migrations-gated): normalize legacy free-text age_range/gender
  // rows (written by mobile EditProfile before PUT validation) onto the canonical
  // AGE_RANGES/GENDERS buckets. Never re-runs once the marker row exists; never
  // blocks startup if it fails (the marker is only written on success).
  try {
    const { normalizeDemographics } = await import("./migrations/normalizeDemographics");
    await normalizeDemographics();
  } catch (error) {
    console.error("[startup] demographics normalization skipped:", error);
  }

  // Every boot (idempotent): one row per (user, interest). Never blocks startup.
  try {
    const { removeDuplicateInterests } = await import("./migrations/removeDuplicateInterests");
    await removeDuplicateInterests();
  } catch (error) {
    console.error("[startup] duplicate-interest clean-up skipped:", error);
  }

  // Idempotent, self-healing: GiST indexes on ST_Point(longitude, latitude)::geography
  // for posts and users, the exact expression the local feed and match
  // candidates filter on. `db:push` drops them (drizzle-kit does not know
  // them), so every boot puts them back. No-op without PostGIS; never blocks
  // startup if it fails.
  try {
    const { addGeographyIndexes } = await import("./migrations/addGeographyIndexes");
    await addGeographyIndexes();
  } catch (error) {
    console.error("[startup] geography index migration skipped:", error);
  }

  // Wire device-attestation verifier (reads env vars set by loadEnv/instrument).
  initAttestation();

  // Surface the load-bearing closed-beta control at boot. A misconfigured
  // INVITE_GATE_ENABLED silently opens signup; this line is the operator's
  // safety net to catch it. (audit A3)
  try {
    const { getJoinPolicy } = await import("./joinPolicy");
    const joinRule = (await getJoinPolicy()).rule;
    log(
      joinRule === "open"
        ? "Joining rule: OPEN — signup is open to anyone"
        : `Joining rule: ${joinRule.toUpperCase()} — signup is restricted`,
    );
  } catch {
    // Never let a log line stop the server booting; sign-up itself fails closed.
    log("Joining rule: UNKNOWN — could not be read; sign-up fails closed");
  }

  // Same idea for the sign-up rate limit: show the value in force, and say so
  // when SIGNUP_LIMIT_PER_HOUR was set to something unreadable and ignored.
  const { signupLimitStartupLine } = await import("./security");
  log(signupLimitStartupLine());
  log(adminPanelStartupLine());
  const { resolveTwoStepKey, twoStepStartupLine } = await import("./adminTwoStepSecrets");
  log(twoStepStartupLine(resolveTwoStepKey(process.env).status));

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    // Serve static files in production
    // Use process.cwd() for Replit deployment compatibility
    const distPath = path.resolve(process.cwd(), "dist", "public");

    // Fatal-misconfiguration guard only. Do NOT log cwd/dist paths or directory
    // listings unconditionally on every start — that leaks filesystem layout into
    // production logs (audit F-M14). The thrown error below is enough to diagnose.
    if (!fs.existsSync(distPath)) {
      throw new Error(
        `Could not find the build directory: ${distPath}, make sure to build the client first`,
      );
    }

    log(`Serving static files from: ${distPath}`);
    // Tell pages which build is current (X-App-Build), so an old admin tab reloads.
    const { buildIdFromIndexHtml, setAppBuild } = await import("./appBuild");
    const html = fs.readFileSync(path.resolve(distPath, "index.html"), "utf8");
    setAppBuild(buildIdFromIndexHtml(html));
    const publicPage = compilePage(html);
    const adminPage = compilePage(withAdminPanelPath(html));

    // Add cache headers for static assets before serving
    app.use((req, res, next) => {
      const filePath = req.path;

      // Versioned assets (JS, CSS with hash) - long cache
      if (/\.(js|css)$/.test(filePath) && /[.-][a-f0-9]{8,}\./.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
      // Images - medium cache
      else if (/\.(jpg|jpeg|png|gif|svg|webp|avif|ico)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=2592000'); // 30 days
      }
      // Fonts - long cache
      else if (/\.(woff|woff2|ttf|otf|eot)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
      // HTML files - no cache (always revalidate)
      else if (/\.html$/.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }

      next();
    });

    // Not index.html: the page goes through the nonce-injecting fallback below.
    app.use(staticFiles(distPath));

    // fall through to index.html if the file doesn't exist
    // In production, inject CSP nonces into script and style tags for security
    app.use("*", (req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

      const isAdmin = isAdminPanelRequest(req.originalUrl);
      if (isAdmin) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      const render = isAdmin ? adminPage : publicPage;
      res.send(render(res.locals.nonce));
    });
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);

  // Safety reviews need a reporter before the first submission.
  // Initialize SupportBot
  try {
    await initializeSupportbot();
    log('SupportBot initialized successfully');
  } catch (error) {
    console.error('Failed to initialize SupportBot:', error);
  }

  // Promisify server.listen() to ensure process stays alive
  await new Promise<void>((resolve, reject) => {
    server.listen({
      port,
      host: process.env.LOADTEST_LOOPBACK === "1" ? "127.0.0.1" : "0.0.0.0",
      // reusePort is unsupported on some platforms (e.g. macOS -> ENOTSUP).
      reusePort: process.platform === "linux",
    }, () => {
      log(`serving on port ${port}`);
      resolve();
    })
    .on('error', (err) => {
      console.error('Failed to start server:', err);
      reject(err);
    });
  });

  log('Server is listening, initializing bots...');

  // Initialize TriviaBot
  try {
    await initializeTriviabot();
    await reviewTravelTrivia();
    log('TriviaBot initialized successfully');
  } catch (error) {
    console.error('Failed to initialize TriviaBot:', error);
  }

  // Initialize DuelBot
  try {
    await initializeDuelBot();
    log('DuelBot initialized successfully');
  } catch (error) {
    console.error('Failed to initialize DuelBot:', error);
  }

  const { startModerationAlerts } = await import("./moderationAlerts");
  startModerationAlerts();
  const { startModeratorInactivity } = await import("./moderatorInactivity");
  startModeratorInactivity();
  const { startTemporaryAccess } = await import("./temporaryAccess");
  startTemporaryAccess();
  const { startAccessRequestAlerts } = await import("./accessRequestAlerts");
  startAccessRequestAlerts();
  const { startLockdownAlerts } = await import("./lockdownAlerts");
  const { closeLockdownStreams } = await import("./lockdownStream");
  startLockdownAlerts();
  const { startFollowUpReminders } = await import("./incidentFollowUpMail");
  startFollowUpReminders();
  const { startStaffAlerts } = await import("./staffSignals");
  startStaffAlerts();
  const { startObservations } = await import("./moderationObservation");
  startObservations();
  const { startPilot } = await import("./moderationPilot");
  startPilot();

  // Auto-complete trivia sessions idle for more than the configured window
  // (SESSION_IDLE_MS, default 24h). They are marked status='expired' — NOT
  // 'completed' — so the bot can distinguish a round abandoned mid-question
  // (swept) from one the user ended themselves (endGameSession → 'completed'),
  // and give a truthful "round expired" reply to a late answer. The 5-minute
  // sweep cadence is unrelated to the idle window.
  setInterval(async () => {
    try {
      const staleCutoff = new Date(Date.now() - SESSION_IDLE_MS);

      const result = await db
        .update(triviaGameSessions)
        .set({
          status: 'expired',
          completedAt: new Date()
        })
        .where(and(
          eq(triviaGameSessions.status, 'active'),
          lt(triviaGameSessions.lastActivityAt, staleCutoff)
        ))
        .returning();

      if (result.length > 0) {
        log(`Cleaned up ${result.length} stale trivia game sessions`);
      }
    } catch (error) {
      console.error('Error cleaning up stale trivia sessions:', error);
    }
  }, 5 * 60 * 1000); // Run every 5 minutes

  log('All initialization complete, server is ready');

  // Graceful shutdown handlers
  const shutdown = async (signal: string) => {
    log(`${signal} received, starting graceful shutdown...`);

    // Open WebSockets keep server.close() from finishing; close them first.
    closeLockdownStreams();
    const closedSockets = closeAllWebSockets();
    if (closedSockets > 0) log(`Closed ${closedSockets} WebSocket connection(s)`);

    server.close(() => {
      log('HTTP server closed');
      process.exit(0);
    });

    // Force shutdown after 10 seconds if graceful shutdown hangs
    setTimeout(() => {
      console.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // uncaughtException / unhandledRejection are handled once, at the top of
  // this file, by installGlobalErrorHandlers(): an unhandled rejection is
  // logged and the server keeps running (one stray promise used to take the
  // only process, and every WebSocket, down); an uncaught exception still exits.

} catch (error) {
  console.error('Fatal error during server initialization:', error);
  process.exit(1);
}
