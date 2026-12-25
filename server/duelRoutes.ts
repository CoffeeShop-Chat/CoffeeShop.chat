import type { Express } from "express";
import { contactPaused } from "./safetyReview";
import { storage } from "./storage";
import { verifyDuelProof } from "./attestation";
import { createDuel, revealNextQuestion, submitAnswer, finalizeDuelIfReady, getDuelResult, listDuelsForUserEnriched, getDuelDetail, countDuelsAwaitingUser, DuelOpponentUnavailableError, DuelRestrictedError } from "./duelEngine";
import { findMatch } from "./duelMatchmaking";
import { getDuelBotId, playBotTurn } from "./initializeDuelBot";
import { createDuelRequestSchema, submitAnswerRequestSchema } from "@shared/schema";
import { duelLimiter, duelProofLimiter, duelProofNetworkLimiter } from "./security";
import { sendNotificationToUser } from "./notificationService";

// A non-uuid :id would reach a parameterized query and throw a Postgres 22P02
// cast error whose message (the SQL) used to be echoed to the client (audit
// F-M01). Reject it up front as an ordinary not-found instead.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(s: unknown): s is string {
  return typeof s === "string" && UUID_RE.test(s);
}

// Kick off the bot's async turn without leaving an unhandled rejection if the
// duel/tables disappear (e.g. between requests, or during a test reset).
function kickBotTurn(duelId: string, botId: string) {
  void playBotTurn(duelId, botId)
    .then(() => finalizeDuelIfReady(duelId))
    .catch(err => console.error("DuelBot turn failed", err));
}

export function registerDuelRoutes(
  app: Express,
  deps: {
    authenticateSession: any;
    csrfProtection: any;
    sendToUser: (userId: string, payload: unknown) => boolean;
    isUserOnline: (userId: string) => boolean;
    /** Should this person get a push? (No open connection, or their app is off screen.)
     *  Without it the old rule applies: push only when nothing could be sent live. */
    wantsPush?: (userId: string) => boolean;
    /** The push sender; replaceable in tests. */
    sendPush?: typeof sendNotificationToUser;
  },
) {
  const { authenticateSession, csrfProtection, sendToUser, isUserOnline } = deps;
  // Looked up at call time, not here: several test files replace the notification
  // module with a partial stand-in, and reading a missing export throws.
  const sendPush: typeof sendNotificationToUser = (...args) => (deps.sendPush ?? sendNotificationToUser)(...args);
  // A phone keeps its connection for a while after the app leaves the screen, so
  // "something was sent live" does not mean anyone saw it. A challenge sent to a
  // sleeping phone used to produce nothing at all (launch test, 2026-12-25).
  const needsPush = (userId: string, live: boolean) => deps.wantsPush ? deps.wantsPush(userId) : !live;

  app.post("/api/duels", authenticateSession, csrfProtection, duelLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = createDuelRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
      const { category, opponentId, allowBot, vsBot } = parsed.data;
      let resolvedOpponentId = opponentId ?? null;
      let isBot = false;
      if (vsBot && resolvedOpponentId) {
        return res.status(400).json({ message: "vsBot cannot be combined with opponentId" });
      }
      if (opponentId) {
        if (opponentId === user.id) {
          return res.status(400).json({ message: "You can't duel yourself" });
        }
        if (await storage.isBotUser(opponentId)) {
          return res.status(400).json({ message: "Use matchmaking to play the bot" });
        }
        if (!(await storage.getUser(opponentId))) {
          return res.status(404).json({ message: "Opponent not found" });
        }
      }
      if (vsBot) {
        // Force a practice duel: skip matchmaking entirely, never consider a
        // human candidate even if one is live/async-matchable in the band.
        resolvedOpponentId = await getDuelBotId();
        isBot = true;
      } else if (!resolvedOpponentId) {
        const match = await findMatch(user.id, isUserOnline, { allowBot });
        if (match.isBot) { resolvedOpponentId = await getDuelBotId(); isBot = true; }
        else if (match.opponentId) { resolvedOpponentId = match.opponentId; }
        else return res.status(409).json({ message: "No opponent available right now" });
      }
      const duel = await createDuel({
        challengerId: user.id, opponentId: resolvedOpponentId,
        category: category ?? null, isBotOpponent: isBot,
      });
      if (isBot) {
        kickBotTurn(duel.id, resolvedOpponentId!);
      } else if (resolvedOpponentId) {
        const live = sendToUser(resolvedOpponentId, { type: "duelChallenge", duelId: duel.id, from: user.username });
        if (needsPush(resolvedOpponentId, live)) {
          await sendPush(resolvedOpponentId, {
            title: `${user.username} challenged you to a Trivia Duel!`,
            body: "Tap to play your turn.",
            data: { duelId: duel.id, type: "duel_challenge" },
          }, { type: "message", priority: "high" });
        }
      }
      // Who the player faces, so the page can say so (it used to show every
      // human match as "Opponent").
      const opponent = resolvedOpponentId ? await storage.getUser(resolvedOpponentId) : undefined;
      res.json({ duel: { ...duel, questionIds: undefined }, opponentUsername: opponent?.username ?? null });
    } catch (e: any) {
      // A thin question pool is a client-actionable condition (pick another
      // category), not a server fault — surface it as 400, not 500.
      if (typeof e?.message === "string" && /Not enough trivia questions/.test(e.message)) {
        return res.status(400).json({ message: e.message });
      }
      if (e instanceof DuelOpponentUnavailableError) return res.status(404).json({ message: e.message });
      if (e instanceof DuelRestrictedError) return res.status(403).json({ message: e.message });
      // Hitting the per-opponent open-duel cap is an anti-spam refusal → 429.
      if (typeof e?.message === "string" && /Too many pending duels/.test(e.message)) {
        return res.status(429).json({ message: e.message });
      }
      res.status(500).json({ message: e?.message || "Failed to create duel" });
    }
  });

  app.get("/api/duels", authenticateSession, async (req, res) => {
    const user = (req as any).user;
    res.json({ duels: await listDuelsForUserEnriched(user.id) });
  });

  // Count of duels awaiting the user's action — feeds the Duels-tab notification
  // badge (mirrors GET /api/messages/unread/count for the Chat tab). Registered
  // before the /:id routes so the literal path isn't shadowed.
  app.get("/api/duels/pending-count", authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      res.json({ count: await countDuelsAwaitingUser(user.id) });
    } catch (e: any) {
      console.error("GET /api/duels/pending-count failed", e?.message ?? e);
      res.status(500).json({ message: "Failed to get pending duel count" });
    }
  });

  app.get("/api/duels/:id/detail", authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!isUuid(req.params.id)) return res.status(404).json({ message: "Duel not found" });
      const duel = await storage.getDuel(req.params.id);
      if (!duel) return res.status(404).json({ message: "Duel not found" });
      if (duel.challengerId !== user.id && duel.opponentId !== user.id) return res.status(403).json({ message: "Not your duel" });
      const detail = await getDuelDetail(req.params.id, user.id);
      res.json({ detail });
    } catch (e: any) {
      console.error("GET /api/duels/:id/detail failed", e?.message ?? e);
      res.status(500).json({ message: "Failed to get duel detail" });
    }
  });

  app.get("/api/duels/:id/next", authenticateSession, duelProofLimiter, duelProofNetworkLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!isUuid(req.params.id)) return res.status(404).json({ message: "Duel not found" });
      const duel = await storage.getDuel(req.params.id);
      if (!duel) return res.status(404).json({ message: "Duel not found" });
      if (duel.challengerId !== user.id && duel.opponentId !== user.id) {
        return res.status(403).json({ message: "Not your duel" });
      }
      const verified = !duel.isBotOpponent && await verifyDuelProof(user.id, duel.id,
        req.header("x-attestation-platform"), req.header("x-attestation-token"));
      const q = await revealNextQuestion(duel.id, user.id, verified);
      res.set("Cache-Control", "no-store").json({ question: q, verified });
    } catch (e: any) {
      console.error("GET /api/duels/:id/next failed", e?.message ?? e);
      res.status(500).json({ message: "Failed to get question" });
    }
  });

  app.post("/api/duels/:id/answer", authenticateSession, csrfProtection, duelProofLimiter, duelProofNetworkLimiter, duelLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!isUuid(req.params.id)) return res.status(404).json({ message: "Duel not found" });
      const parsed = submitAnswerRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
      const duel = await storage.getDuel(req.params.id);
      if (!duel) return res.status(404).json({ message: "Duel not found" });
      if (duel.challengerId !== user.id && duel.opponentId !== user.id) {
        return res.status(403).json({ message: "Not your duel" });
      }
      const verified = !duel.isBotOpponent && await verifyDuelProof(user.id, duel.id,
        req.header("x-attestation-platform"), req.header("x-attestation-token"));
      const result = await submitAnswer(duel.id, user.id, parsed.data.questionId, parsed.data.selectedAnswer, verified);
      if (result.accepted && !result.duplicate && result.runComplete) {
        const fresh = await storage.getDuel(req.params.id);
        if (fresh?.status === "completed") {
          for (const uid of [fresh.challengerId, fresh.opponentId]) {
            if (uid && !(await contactPaused(uid))) sendToUser(uid, { type: "duelComplete", duelId: fresh.id, winnerId: fresh.winnerId });
          }
        } else if (fresh?.opponentId && fresh.opponentId !== user.id && !fresh.isBotOpponent && !(await contactPaused(fresh.opponentId))) {
          const live = sendToUser(fresh.opponentId, { type: "duelChallenge", duelId: fresh.id, from: user.username });
          if (needsPush(fresh.opponentId, live)) {
            await sendPush(fresh.opponentId, {
              title: "Your turn in a Trivia Duel!",
              body: `${user.username} is waiting for your answers.`,
              data: { duelId: fresh.id, type: "duel_turn" },
            }, { type: "message", priority: "high" });
          }
        }
      }
      res.json(result);
    } catch (e: any) {
      console.error("POST /api/duels/:id/answer failed", e?.message ?? e);
      res.status(500).json({ message: "Failed to submit answer" });
    }
  });

  app.post("/api/duels/:id/rematch", authenticateSession, csrfProtection, duelLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!isUuid(req.params.id)) return res.status(404).json({ message: "Duel not found" });
      const prev = await storage.getDuel(req.params.id);
      if (!prev) return res.status(404).json({ message: "Duel not found" });
      if (prev.challengerId !== user.id && prev.opponentId !== user.id) {
        return res.status(403).json({ message: "Not your duel" });
      }
      const opponentId = prev.challengerId === user.id ? prev.opponentId : prev.challengerId;
      const duel = await createDuel({
        challengerId: user.id, opponentId, category: prev.category, isBotOpponent: prev.isBotOpponent,
      });
      if (prev.isBotOpponent && opponentId) {
        kickBotTurn(duel.id, opponentId);
      }
      res.json({ duel: { ...duel, questionIds: undefined } });
    } catch (e: any) {
      if (e instanceof DuelOpponentUnavailableError) return res.status(404).json({ message: e.message });
      if (e instanceof DuelRestrictedError) return res.status(403).json({ message: e.message });
      if (typeof e?.message === "string" && /Too many pending duels/.test(e.message)) {
        return res.status(429).json({ message: e.message });
      }
      console.error("POST /api/duels/:id/rematch failed", e?.message ?? e);
      res.status(500).json({ message: "Failed to rematch" });
    }
  });

  app.get("/api/duels/:id/result", authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!isUuid(req.params.id)) return res.status(404).json({ message: "Duel not found" });
      const duel = await storage.getDuel(req.params.id);
      if (!duel) return res.status(404).json({ message: "Duel not found" });
      if (duel.challengerId !== user.id && duel.opponentId !== user.id) {
        return res.status(403).json({ message: "Not your duel" });
      }
      const result = await getDuelResult(req.params.id, user.id);
      res.json({ result });
    } catch (e: any) {
      console.error("GET /api/duels/:id/result failed", e?.message ?? e);
      res.status(500).json({ message: "Failed to get result" });
    }
  });

  app.get("/api/me/stats", authenticateSession, async (req, res) => {
    const user = (req as any).user;
    const stats = await storage.getOrCreateUserGameStats(user.id);
    res.json({ stats });
  });
}
