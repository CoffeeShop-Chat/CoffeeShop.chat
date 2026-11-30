import type { Express, RequestHandler } from "express";
import { storage } from "./storage";
import { badgeStateForRow } from "./badges";
import { BADGE_MIN_ANSWERS, BADGE_MIN_ACCURACY, BADGE_ACTIVE_WINDOW_DAYS } from "./badgeConfig";

/** Own-user badge progress. States come from stats alone (anonymous users see
 *  honest progress); PUBLIC payloads enforce isRegistered via computeBadges —
 *  the client uses `isRegistered` here to show a "register to display" hint. */
export function registerBadgeRoutes(app: Express, deps: {
  authenticateSession: RequestHandler; apiLimiter: RequestHandler;
}): void {
  const { authenticateSession, apiLimiter } = deps;

  app.get("/api/me/badges", authenticateSession, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      const rows = await storage.getUserCategoryStats(me.id);
      const now = new Date();
      res.json({
        thresholds: {
          minAnswers: BADGE_MIN_ANSWERS,
          minAccuracy: BADGE_MIN_ACCURACY,
          activeWindowDays: BADGE_ACTIVE_WINDOW_DAYS,
        },
        isRegistered: !!me.isRegistered,
        categories: rows.map((r) => ({
          interest: r.interest,
          answerCount: r.answerCount,
          correctCount: r.correctCount,
          accuracy: r.answerCount > 0 ? r.correctCount / r.answerCount : 0,
          duelsPlayed: r.duelsPlayed,
          lastQualifyingDuelAt: r.lastQualifyingDuelAt,
          state: badgeStateForRow(r, now),
        })),
      });
    } catch (error) {
      console.error("Get my badges error:", error);
      res.status(500).json({ message: "Failed to load badges" });
    }
  });
}
