import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { storage } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { users, botUsers } from "@shared/schema";
import { eq } from "drizzle-orm";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel, revealNextQuestion, submitAnswer, finalizeDuelIfReady, expireStaleDuels, getDuelResult, listDuelsForUserEnriched, getDuelDetail, countDuelsAwaitingUser } from "../../server/duelEngine";
import { registerDuelRoutes } from "../../server/duelRoutes";
import { createAuthedUser } from "../helpers/auth";
import { DUEL_QUESTION_COUNT } from "../../server/duelConfig";

beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

async function playFullRun(duelId: string, userId: string, answerCorrectly: boolean) {
  while (true) {
    const q = await revealNextQuestion(duelId, userId, true);
    if (!q) break;
    const full = await storage.getTriviaQuestion(q.questionId);
    const answer = answerCorrectly ? full!.correctAnswer : "definitely-wrong-xyz";
    await submitAnswer(duelId, userId, q.questionId, answer, true);
  }
}

describe("countDuelsAwaitingUser (Duels-tab notification badge)", () => {
  it("counts non-terminal duels where the user still needs to play, and drops to 0 once they finish", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    // No duels yet → 0 for both.
    expect(await countDuelsAwaitingUser(opponent.id)).toBe(0);

    // A challenges B. Neither has played → both have a duel awaiting their action.
    const duel = await createDuel({ challengerId: challenger.id, opponentId: opponent.id, category: null, isBotOpponent: false });
    expect(await countDuelsAwaitingUser(opponent.id)).toBe(1); // B was challenged — this is what lights the tab
    expect(await countDuelsAwaitingUser(challenger.id)).toBe(1);

    // Once B plays their full run, B has nothing awaiting; the challenger still does until they play.
    await playFullRun(duel.id, opponent.id, true);
    expect(await countDuelsAwaitingUser(opponent.id)).toBe(0);
    expect(await countDuelsAwaitingUser(challenger.id)).toBe(1);
  });
});

describe("createDuel", () => {
  it("freezes N questions and seeds participant + stats rows", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    const duel = await createDuel({ challengerId: challenger.id, opponentId: opponent.id, category: null, isBotOpponent: false });
    expect(duel.questionIds).toHaveLength(DUEL_QUESTION_COUNT);
    expect(duel.status).toBe("pending");
    expect(duel.expiresAt.getTime()).toBeGreaterThan(Date.now());
    const participants = await storage.getDuelParticipants(duel.id);
    expect(participants).toHaveLength(2);
    const stats = await storage.getOrCreateUserGameStats(challenger.id);
    expect(stats.glickoRating).toBe(1500);
  });

  it("atomically seeds both participant rows (both exist immediately after createDuel returns)", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    const duel = await createDuel({ challengerId: challenger.id, opponentId: opponent.id, category: null, isBotOpponent: false });
    const participants = await storage.getDuelParticipants(duel.id);
    expect(participants).toHaveLength(2);
    const userIds = participants.map(p => p.userId).sort();
    expect(userIds).toEqual([challenger.id, opponent.id].sort());
    // both carry their starting rating (proves the transactional seed ran fully)
    for (const p of participants) expect(p.ratingBefore).toBe(1500);
  });

  it("seeds exactly one participant for a duel without an opponent", async () => {
    const challenger = await createAuthedUser();
    const duel = await createDuel({ challengerId: challenger.id, opponentId: null, category: null, isBotOpponent: false });
    const participants = await storage.getDuelParticipants(duel.id);
    expect(participants).toHaveLength(1);
    expect(participants[0].userId).toBe(challenger.id);
  });
});

describe("findDuelOpponentCandidates", () => {
  it("includes brand-new unrated users (no stats row yet) within the rating band", async () => {
    const u1 = await createAuthedUser();
    const u2 = await createAuthedUser();
    // Neither has played a duel, so neither has a userGameStats row.
    const candidates = await storage.findDuelOpponentCandidates(u1.id, 1500 - 500, 1500 + 500, 20);
    const ids = candidates.map(c => c.userId);
    expect(ids).toContain(u2.id); // unrated user is now matchable
  });

  it("excludes the searching user (self)", async () => {
    const u1 = await createAuthedUser();
    await createAuthedUser();
    const candidates = await storage.findDuelOpponentCandidates(u1.id, 1500 - 500, 1500 + 500, 20);
    const ids = candidates.map(c => c.userId);
    expect(ids).not.toContain(u1.id);
  });

  it("excludes long-dead accounts outside the recency window", async () => {
    const u1 = await createAuthedUser();
    const stale = await createAuthedUser();
    // Push the stale user well outside the 14-day active window.
    await db.update(users)
      .set({ lastActive: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) })
      .where(eq(users.id, stale.id));
    const candidates = await storage.findDuelOpponentCandidates(u1.id, 1500 - 500, 1500 + 500, 20);
    const ids = candidates.map(c => c.userId);
    expect(ids).not.toContain(stale.id);
  });

  it("excludes bot users", async () => {
    const u1 = await createAuthedUser();
    const bot = await createAuthedUser();
    await db.insert(botUsers).values({ userId: bot.id, botType: "duel", isActive: true } as any);
    const candidates = await storage.findDuelOpponentCandidates(u1.id, 1500 - 500, 1500 + 500, 20);
    const ids = candidates.map(c => c.userId);
    expect(ids).not.toContain(bot.id);
  });
});

describe("revealNextQuestion", () => {
  it("returns the next unanswered question WITHOUT the correct answer and records reveal time", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const q = await revealNextQuestion(duel.id, a.id);
    expect(q).not.toBeNull();
    expect(q!.question).toBeTruthy();
    expect(q!.options).toHaveLength(4);
    expect(q!.index).toBe(0);
    expect((q as any).correctAnswer).toBeUndefined();
    const answers = await storage.getDuelAnswers(duel.id, a.id);
    expect(answers).toHaveLength(1);
    expect(answers[0].answeredAt).toBeNull();
    expect(answers[0].serverRevealedAt).toBeInstanceOf(Date);
  });
  it("includes non-empty difficulty and interest on the revealed question", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const q = await revealNextQuestion(duel.id, a.id);
    expect(q).not.toBeNull();
    expect(q!.difficulty).toBeTruthy();
    expect(q!.interest).toBeTruthy();
  });
});

describe("submitAnswer", () => {
  it("scores a correct answer; a second submit to the same question is a no-op duplicate, not a re-score", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const q = await revealNextQuestion(duel.id, a.id);
    const correct = await storage.getTriviaQuestion(q!.questionId);
    const first = await submitAnswer(duel.id, a.id, q!.questionId, correct!.correctAnswer);
    expect(first.accepted).toBe(true);
    expect(first.isCorrect).toBe(true);
    expect(first.pointsAwarded).toBeGreaterThanOrEqual(100);
    // A second submit to an already-answered question is a duplicate (client
    // retry after a lost response), not a fresh re-score — full coverage in the
    // "submitAnswer duplicate submission (idempotent retry)" tests below.
    const second = await submitAnswer(duel.id, a.id, q!.questionId, correct!.correctAnswer);
    expect(second.accepted).toBe(true);
    expect(second.pointsAwarded).toBe(first.pointsAwarded);
  });
  it("rejects an answer to a question that was never revealed (no reveal row)", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const res = await submitAnswer(duel.id, a.id, duel.questionIds[2], "anything");
    expect(res.accepted).toBe(false);
  });
});

describe("finalizeDuelIfReady", () => {
  it("does not finalize until both players have finished", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    const r = await finalizeDuelIfReady(duel.id);
    expect(r.finalized).toBe(false);
    const mid = await storage.getDuel(duel.id);
    expect(mid!.status).toBe("awaiting_opponent");
  });
  it("settles ratings for a human duel: winner gains, loser loses", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);
    const r = await finalizeDuelIfReady(duel.id);
    expect(r.finalized).toBe(true);
    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("completed");
    expect(done!.winnerId).toBe(a.id);
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    const bStats = await storage.getOrCreateUserGameStats(b.id);
    expect(aStats.glickoRating).toBeGreaterThan(1500);
    expect(aStats.wins).toBe(1);
    expect(bStats.glickoRating).toBeLessThan(1500);
    expect(bStats.losses).toBe(1);
  });
  it("does NOT change ratings for a bot duel (rating-neutral)", async () => {
    const a = await createAuthedUser();
    const bot = await createAuthedUser({ username: `botclone_${Math.floor(performance.now())}` });
    const duel = await createDuel({ challengerId: a.id, opponentId: bot.id, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, bot.id, false);
    await finalizeDuelIfReady(duel.id);
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    expect(aStats.glickoRating).toBe(1500);
    expect(aStats.totalDuels).toBe(0);
  });
});

describe("expireStaleDuels", () => {
  it("marks past-window unfinished duels as expired without penalizing the player who showed", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await storage.updateDuel(duel.id, { expiresAt: new Date(Date.now() - 1000) });
    const count = await expireStaleDuels();
    expect(count).toBeGreaterThanOrEqual(1);
    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("expired");
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    expect(aStats.glickoRating).toBe(1500);
    expect(aStats.totalDuels).toBe(0);
  });
});

describe("expiry forfeit semantics (forfeit win, no rating)", () => {
  it("awards the sole finisher a forfeit win on expiry, with no rating/stat change", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true); // A finishes; B ghosts
    await storage.updateDuel(duel.id, { expiresAt: new Date(Date.now() - 1000) });
    await expireStaleDuels();

    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("expired");
    expect(done!.winnerId).toBe(a.id); // forfeit win to the finisher

    const aResult = await getDuelResult(duel.id, a.id);
    expect(aResult.outcome).toBe("won");
    expect(aResult.yourRatingAfter).toBeNull(); // no rating applied
    const bResult = await getDuelResult(duel.id, b.id);
    expect(bResult.outcome).toBe("lost");

    // Ratings and W/L untouched for both players.
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    const bStats = await storage.getOrCreateUserGameStats(b.id);
    expect(aStats.glickoRating).toBe(1500);
    expect(aStats.wins).toBe(0);
    expect(aStats.totalDuels).toBe(0);
    expect(bStats.glickoRating).toBe(1500);
    expect(bStats.losses).toBe(0);
  });

  it("stays a no-contest draw when neither player finished", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await storage.updateDuel(duel.id, { expiresAt: new Date(Date.now() - 1000) });
    await expireStaleDuels();

    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("expired");
    expect(done!.winnerId).toBeNull();
    expect((await getDuelResult(duel.id, a.id)).outcome).toBe("draw");
  });

  it("never awards a forfeit win on an expired bot (practice) duel", async () => {
    const a = await createAuthedUser();
    const botId = await (await import("../../server/initializeDuelBot")).initializeDuelBot();
    const duel = await createDuel({ challengerId: a.id, opponentId: botId, category: null, isBotOpponent: true });
    await playFullRun(duel.id, botId, true); // bot finishes; human ghosts
    await storage.updateDuel(duel.id, { expiresAt: new Date(Date.now() - 1000) });
    await expireStaleDuels();

    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("expired");
    expect(done!.winnerId).toBeNull(); // practice duel: no forfeit win
  });
});

describe("finalize/expire idempotency & race-safety", () => {
  it("calling finalizeDuelIfReady twice does not double-count stats", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);
    await finalizeDuelIfReady(duel.id);
    await finalizeDuelIfReady(duel.id); // second call must be a no-op for stats
    const aStats = await storage.getOrCreateUserGameStats(a.id);
    expect(aStats.wins).toBe(1);
    expect(aStats.totalDuels).toBe(1);
  });

  it("expireStaleDuels does NOT clobber an already-completed duel", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false); // completes the duel
    await storage.updateDuel(duel.id, { expiresAt: new Date(Date.now() - 1000) }); // force past-window
    await expireStaleDuels();
    const done = await storage.getDuel(duel.id);
    expect(done!.status).toBe("completed"); // not clobbered to expired
  });
});

describe("identity carry-over", () => {
  it("keeps the same user id (and thus stats) after credentials are linked", async () => {
    const a = await createAuthedUser();
    const botId = await (await import("../../server/initializeDuelBot")).getDuelBotId();
    const duel = await createDuel({ challengerId: a.id, opponentId: botId, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    const before = await storage.getOrCreateUserGameStats(a.id);

    await storage.createUserCredential({
      userId: a.id, email: `${a.username}@example.com`, passwordHash: "x",
      emailVerified: false, verificationToken: "tok",
      verificationTokenExpiresAt: new Date(Date.now() + 3600_000), failedLoginAttempts: 0,
    } as any);
    await storage.verifyUserEmail(a.id);

    const user = await storage.getUser(a.id);
    expect(user!.isRegistered).toBe(true);
    const after = await storage.getOrCreateUserGameStats(a.id);
    expect(after.totalDuels).toBe(before.totalDuels);
  });
});

describe("duel routes", () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  const authenticateSession = async (req: any, res: any, next: any) => {
    const token = req.cookies?.sessionToken;
    const u = token ? await storage.getUserBySessionToken(token) : null;
    if (!u) return res.status(401).json({ message: "no" });
    req.user = u; next();
  };
  const csrfPass = (_req: any, _res: any, next: any) => next();
  registerDuelRoutes(app, {
    authenticateSession,
    csrfProtection: csrfPass,
    sendToUser: () => false,
    isUserOnline: () => false,
  });

  it("creates a bot duel and plays it end-to-end via HTTP", async () => {
    const a = await createAuthedUser();
    const create = await request(app).post("/api/duels")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ allowBot: true });
    expect(create.status).toBe(200);
    expect(create.body.duel.questionIds).toBeUndefined();
    const duelId = create.body.duel.id;
    expect(create.body.duel.isBotOpponent).toBe(true);
    while (true) {
      const nx = await request(app).get(`/api/duels/${duelId}/next`).set("Cookie", `sessionToken=${a.sessionToken}`);
      if (!nx.body.question) break;
      const full = await storage.getTriviaQuestion(nx.body.question.questionId);
      await request(app).post(`/api/duels/${duelId}/answer`)
        .set("Cookie", `sessionToken=${a.sessionToken}`)
        .send({ questionId: nx.body.question.questionId, selectedAnswer: full!.correctAnswer });
    }
    const stats = await request(app).get("/api/me/stats").set("Cookie", `sessionToken=${a.sessionToken}`);
    expect(stats.body.stats.glickoRating).toBe(1500);
  });

  // Audit F-M01: a non-uuid :id used to reach storage.getDuel() and throw a
  // Postgres 22P02 cast error whose message (the parameterized SQL) was echoed
  // in the 500 body — schema disclosure to any authed user. It must 404 cleanly
  // with no DB internals in the response.
  it("rejects a non-uuid :id with 404 and leaks no SQL (F-M01)", async () => {
    const a = await createAuthedUser();
    const sqlLeak = /select |from |where |"duels"|22P02|invalid input syntax/i;
    for (const path of [
      "/api/duels/not-a-uuid/detail",
      "/api/duels/not-a-uuid/next",
      "/api/duels/not-a-uuid/result",
    ]) {
      const res = await request(app).get(path).set("Cookie", `sessionToken=${a.sessionToken}`);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Duel not found");
      expect(JSON.stringify(res.body)).not.toMatch(sqlLeak);
    }
    const answer = await request(app)
      .post("/api/duels/not-a-uuid/answer")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ questionId: "00000000-0000-0000-0000-000000000000", selectedAnswer: "x" });
    expect(answer.status).toBe(404);
    expect(JSON.stringify(answer.body)).not.toMatch(sqlLeak);
  });

  // Root cause: "Play DuelBot" on mobile only sent allowBot, which merely
  // PERMITS the bot as a last-resort fallback — chooseOpponent still prefers
  // a live/async human candidate in the rating band. vsBot must skip
  // matchmaking entirely and force the DuelBot, regardless of who else is
  // matchable.
  it("vsBot: true forces a bot duel even when a human candidate exists in the rating band", async () => {
    const a = await createAuthedUser();
    await createAuthedUser(); // human candidate within the default rating band
    const create = await request(app).post("/api/duels")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ vsBot: true });
    expect(create.status).toBe(200);
    expect(create.body.duel.isBotOpponent).toBe(true);
  });

  // The web page showed every human match as "live · Opponent": create did not
  // say who the opponent is (multi-user test, 2026-12-16).
  it("create names the opponent: a person's username, or DuelBot", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const human = await request(app).post("/api/duels")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ opponentId: b.id });
    expect(human.status).toBe(200);
    expect(human.body.opponentUsername).toBe(b.username);
    const bot = await request(app).post("/api/duels")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ vsBot: true });
    expect(bot.body.opponentUsername).toBe("DuelBot");
  });

  it("rejects vsBot combined with opponentId with 400", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const create = await request(app).post("/api/duels")
      .set("Cookie", `sessionToken=${a.sessionToken}`)
      .send({ vsBot: true, opponentId: b.id });
    expect(create.status).toBe(400);
  });
});

// A submit's HTTP response can be lost after it commits (network drop); the
// client's retry path then re-POSTs the same questionId. submitAnswer must be
// idempotent for that case — return the ORIGINAL committed result rather than
// the generic rejected shape (which used to read to the client as "incorrect"
// with a stale score and a wrong runComplete).
describe("submitAnswer duplicate submission (idempotent retry)", () => {
  it("returns the original committed result for a duplicate mid-run submit, without re-scoring", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const q = await revealNextQuestion(duel.id, a.id);
    const full = await storage.getTriviaQuestion(q!.questionId);
    const first = await submitAnswer(duel.id, a.id, q!.questionId, full!.correctAnswer);
    expect(first.accepted).toBe(true);

    const participantsAfterFirst = await storage.getDuelParticipants(duel.id);
    const scoreAfterFirst = participantsAfterFirst.find(p => p.userId === a.id)!.score;

    // Client retry after a lost response: same questionId, any answer string.
    const retry = await submitAnswer(duel.id, a.id, q!.questionId, "some-other-string-entirely");
    expect(retry.accepted).toBe(true);
    expect(retry.isCorrect).toBe(first.isCorrect);
    expect(retry.pointsAwarded).toBe(first.pointsAwarded);
    expect(retry.correctAnswer).toBe(first.correctAnswer);
    expect(retry.runComplete).toBe(first.runComplete);

    // No double-award: the participant's score is unchanged by the duplicate.
    const participantsAfterRetry = await storage.getDuelParticipants(duel.id);
    const scoreAfterRetry = participantsAfterRetry.find(p => p.userId === a.id)!.score;
    expect(scoreAfterRetry).toBe(scoreAfterFirst);
  });

  it("returns the committed result for a duplicate submit of the LAST question after auto-finalize", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true); // a finishes first; duel not yet terminal

    // Play b's run by hand, capturing the LAST question's id and its original
    // result — b's final answer is the one that auto-finalizes the duel.
    let lastQuestionId = "";
    let lastResult: Awaited<ReturnType<typeof submitAnswer>> | undefined;
    while (true) {
      const q = await revealNextQuestion(duel.id, b.id);
      if (!q) break;
      const full = await storage.getTriviaQuestion(q.questionId);
      lastQuestionId = q.questionId;
      lastResult = await submitAnswer(duel.id, b.id, q.questionId, full!.correctAnswer);
    }
    expect(lastResult).toBeDefined();
    expect(lastResult!.runComplete).toBe(true);
    const doneDuel = await storage.getDuel(duel.id);
    expect(doneDuel!.status).toBe("completed"); // auto-finalized by b's last submit

    // Retry: the client never saw lastResult (response lost in transit). Before
    // the fix this hits the duel.status === "completed" guard and returns the
    // generic rejected shape (accepted:false, empty correctAnswer, runComplete:false).
    const retry = await submitAnswer(duel.id, b.id, lastQuestionId, "anything-goes");
    expect(retry.accepted).toBe(true);
    expect(retry.runComplete).toBe(true);
    expect(retry.pointsAwarded).toBe(lastResult!.pointsAwarded);
    expect(retry.correctAnswer).toBeTruthy();
    expect(retry.correctAnswer).toBe(lastResult!.correctAnswer);
  });
});

describe("getDuelResult", () => {
  it("hides opponent score until the duel is terminal, then reveals the head-to-head", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true); // a done, b not yet
    const early = await getDuelResult(duel.id, a.id);
    expect(early.ready).toBe(false);
    expect(early.outcome).toBe("pending");
    expect(early.opponentScore).toBe(0); // hidden until terminal
    expect(early.answers).toHaveLength(0);

    await playFullRun(duel.id, b.id, false); // completes the duel (a wins)
    const final = await getDuelResult(duel.id, a.id);
    expect(final.ready).toBe(true);
    expect(final.outcome).toBe("won");
    expect(final.yourScore).toBeGreaterThan(final.opponentScore);
    expect(final.opponentUsername).toBe(b.username);
    expect(final.opponentId).toBe(b.id); // human opponent's id, from a's perspective
    expect(final.answers.length).toBeGreaterThan(0);
    expect(final.answers[0].correctAnswer).toBeTruthy(); // answers revealed post-game

    const loserView = await getDuelResult(duel.id, b.id);
    expect(loserView.outcome).toBe("lost");
    expect(loserView.opponentId).toBe(a.id); // mirrored: from b's perspective the opponent is a
  });
});

describe("submitAnswer reveals the correct answer", () => {
  it("returns the question's actual correctAnswer on a successful submit", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const q = await revealNextQuestion(duel.id, a.id);
    const full = await storage.getTriviaQuestion(q!.questionId);
    // Answer incorrectly so the feedback bar would need to name the answer.
    const result = await submitAnswer(duel.id, a.id, q!.questionId, "definitely-wrong-xyz");
    expect(result.accepted).toBe(true);
    expect(result.isCorrect).toBe(false);
    expect(result.correctAnswer).toBeTruthy();
    expect(result.correctAnswer).toBe(full!.correctAnswer);
  });

  it("returns an empty correctAnswer when the submit is rejected", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    // Never revealed -> rejected.
    const res = await submitAnswer(duel.id, a.id, duel.questionIds[3], "anything");
    expect(res.accepted).toBe(false);
    expect(res.correctAnswer).toBe("");
  });
});

describe("getDuelResult rating delta", () => {
  it("exposes the viewer's rating before/after for a completed rated duel (rating moved)", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);
    await finalizeDuelIfReady(duel.id);

    const winnerView = await getDuelResult(duel.id, a.id);
    expect(winnerView.outcome).toBe("won");
    expect(winnerView.yourRatingBefore).not.toBeNull();
    expect(winnerView.yourRatingAfter).not.toBeNull();
    expect(winnerView.yourRatingAfter).not.toBe(winnerView.yourRatingBefore); // rating moved
    expect(winnerView.yourRatingAfter!).toBeGreaterThan(winnerView.yourRatingBefore!);
  });

  it("leaves rating before/after null for a bot duel (rating-neutral)", async () => {
    const a = await createAuthedUser();
    const botId = await (await import("../../server/initializeDuelBot")).getDuelBotId();
    const duel = await createDuel({ challengerId: a.id, opponentId: botId, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, botId, false);
    await finalizeDuelIfReady(duel.id);

    const view = await getDuelResult(duel.id, a.id);
    expect(view.isBotOpponent).toBe(true);
    expect(view.opponentId).toBeNull(); // never expose a friendable id for a bot opponent
    expect(view.yourRatingBefore).toBeNull();
    expect(view.yourRatingAfter).toBeNull();
  });
});

describe("revealNextQuestion on a terminal duel", () => {
  it("returns null and creates no reveal rows once the duel is expired", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await storage.updateDuel(duel.id, { status: "expired" });

    const q = await revealNextQuestion(duel.id, a.id);
    expect(q).toBeNull();
    const answers = await storage.getDuelAnswers(duel.id, a.id);
    expect(answers).toHaveLength(0); // no reveal row written for a terminal duel
  });
});

describe("listDuelsForUserEnriched", () => {
  it("hides opponentScore while non-terminal and reveals it once terminal (fairness)", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });

    // a has played, b has not -> non-terminal from a's perspective
    await playFullRun(duel.id, a.id, true);
    const midList = await listDuelsForUserEnriched(a.id);
    const midRow = midList.find(d => d.id === duel.id)!;
    expect(midRow).toBeTruthy();
    expect(midRow.opponentUsername).toBe(b.username);
    expect(midRow.uiStatus).toBe("waiting"); // a played, opponent hasn't
    expect(midRow.yourScore).toBeGreaterThan(0);
    expect(midRow.opponentScore).toBeNull(); // fairness: hidden while non-terminal

    // b who hasn't played yet should see "your-turn"
    const bMidList = await listDuelsForUserEnriched(b.id);
    const bMidRow = bMidList.find(d => d.id === duel.id)!;
    expect(bMidRow.uiStatus).toBe("your-turn");
    expect(bMidRow.opponentScore).toBeNull();

    // complete the duel -> terminal
    await playFullRun(duel.id, b.id, false);
    await finalizeDuelIfReady(duel.id);
    const finalList = await listDuelsForUserEnriched(a.id);
    const finalRow = finalList.find(d => d.id === duel.id)!;
    expect(finalRow.uiStatus).toBe("won");
    expect(typeof finalRow.opponentScore).toBe("number"); // revealed once terminal
    expect(finalRow.meta.startsWith("rated")).toBe(true);
  });

  it("marks a bot duel as practice", async () => {
    const a = await createAuthedUser();
    const botId = await (await import("../../server/initializeDuelBot")).getDuelBotId();
    const duel = await createDuel({ challengerId: a.id, opponentId: botId, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    const list = await listDuelsForUserEnriched(a.id);
    const row = list.find(d => d.id === duel.id)!;
    expect(row.isBotOpponent).toBe(true);
    expect(row.meta).toBe("practice");
  });
});

describe("getDuelDetail", () => {
  it("exposes opponent rating but never an opponent score field (fairness)", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true); // non-terminal

    const detail = await getDuelDetail(duel.id, a.id);
    expect(detail.id).toBe(duel.id);
    expect(detail.you.finished).toBe(true);
    expect(detail.opponent).not.toBeNull();
    expect(detail.opponent!.username).toBe(b.username);
    expect(typeof detail.opponent!.rating).toBe("number"); // rating exposed
    expect(detail.opponent!.finished).toBe(false);
    // fairness: no opponent score anywhere in the detail payload
    expect("score" in (detail.opponent as object)).toBe(false);
    expect((detail as any).opponentScore).toBeUndefined();
  });
});

describe("enriched duel meta — rating delta guard", () => {
  it("shows '+/-N' for a settled rated duel and a neutral 'rated' when ratingAfter is missing", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false); // completes; ratings settled + snapshotted

    let mine = (await listDuelsForUserEnriched(a.id)).find(d => d.id === duel.id)!;
    expect(mine.meta).toMatch(/^rated · [+-]\d+$/); // real delta present

    // Simulate a legacy row finalized before rating snapshots were persisted.
    await storage.updateDuelParticipant(duel.id, a.id, { ratingAfter: null as any });
    mine = (await listDuelsForUserEnriched(a.id)).find(d => d.id === duel.id)!;
    expect(mine.meta).toBe("rated"); // neutral fallback, not a bogus "-1500"
  });
});

it("one unverified submission makes a mixed duel casual, even after a verified retry", async () => {
  const a = await createAuthedUser(), b = await createAuthedUser();
  const duel = await createDuel({challengerId:a.id,opponentId:b.id,category:null,isBotOpponent:false});
  const q = await revealNextQuestion(duel.id, a.id, true);
  await submitAnswer(duel.id, a.id, q!.questionId, "wrong");
  await submitAnswer(duel.id, a.id, q!.questionId, "wrong", true);
  await playFullRun(duel.id, a.id, true);
  await playFullRun(duel.id, b.id, false);
  for (const id of [a.id,b.id]) {
    expect((await storage.getOrCreateUserGameStats(id)).totalDuels).toBe(0);
    expect((await storage.getUser(id))?.beanBalance).toBe(0);
    expect((await listDuelsForUserEnriched(id))[0].meta).toBe("casual");
  }
});

it("cannot recover ranked eligibility after reopening a question on an unverified client", async () => {
  const a = await createAuthedUser(), b = await createAuthedUser();
  const duel = await createDuel({challengerId:a.id,opponentId:b.id,category:null,isBotOpponent:false});
  const original = await revealNextQuestion(duel.id, a.id, true);
  expect((await revealNextQuestion(duel.id, a.id))?.questionId).toBe(original?.questionId);
  await playFullRun(duel.id, a.id, true);
  await playFullRun(duel.id, b.id, false);
  expect((await getDuelResult(duel.id,a.id)).yourRatingAfter).toBeNull();
});

describe("fair play across reconnects and scoring changes", () => {
  it("uses the stored rules for both players and for duplicate results", async () => {
    const a = await createAuthedUser(), b = await createAuthedUser();
    const duel = await createDuel({challengerId:a.id,opponentId:b.id,category:null,isBotOpponent:false});
    expect(duel.scoringRules).toMatchObject({timerMs:15000,basePoints:100,speedBonus:25,fullBonusMs:3000});
    await storage.updateDuel(duel.id, {scoringRules:{timerMs:24000,basePoints:50,speedBonus:11,fullBonusMs:10000}});
    for (const player of [a,b]) {
      const q = (await revealNextQuestion(duel.id,player.id,true))!;
      expect(q.timerMs).toBe(24000);
      const answer = (await storage.getTriviaQuestion(q.questionId))!.correctAnswer;
      expect(await submitAnswer(duel.id,player.id,q.questionId,answer,true)).toMatchObject({
        pointsAwarded:61,basePoints:50,speedBonus:11,timedOut:false,
      });
      expect(await submitAnswer(duel.id,player.id,q.questionId,"wrong",true)).toMatchObject({
        pointsAwarded:61,basePoints:50,speedBonus:11,duplicate:true,
      });
    }
  });

  it("returns only remaining time and never credits a late correct answer", async () => {
    const a = await createAuthedUser(), b = await createAuthedUser();
    const duel = await createDuel({challengerId:a.id,opponentId:b.id,category:null,isBotOpponent:false});
    const q = (await revealNextQuestion(duel.id,a.id))!;
    const { duelAnswers } = await import("@shared/schema");
    const rewind = (ms:number) => db.update(duelAnswers)
      .set({serverRevealedAt:new Date(Date.now()-ms)}).where(eq(duelAnswers.duelId,duel.id));
    await rewind(5000);
    const reopened = (await revealNextQuestion(duel.id,a.id))!;
    expect(reopened.remainingMs).toBeLessThanOrEqual(q.timerMs-5000);
    expect(reopened.remainingMs).toBeGreaterThan(0);
    await rewind(q.timerMs + 500);
    expect((await revealNextQuestion(duel.id,a.id))!.remainingMs).toBe(0);
    const answer = (await storage.getTriviaQuestion(q.questionId))!.correctAnswer;
    expect(await submitAnswer(duel.id,a.id,q.questionId,answer)).toMatchObject({
      accepted:true,isCorrect:false,timedOut:true,pointsAwarded:0,
    });
    expect((await storage.getDuelAnswers(duel.id,a.id))[0].isCorrect).toBe(false);
  });

  it("keeps pre-rollout games casual even with old attestation flags", async () => {
    const a = await createAuthedUser(), b = await createAuthedUser();
    const duel = await createDuel({challengerId:a.id,opponentId:b.id,category:null,isBotOpponent:false});
    await storage.updateDuel(duel.id,{scoringRules:null});
    await playFullRun(duel.id,a.id,true);
    await playFullRun(duel.id,b.id,false);
    expect((await getDuelResult(duel.id,a.id)).yourRatingAfter).toBeNull();
    expect((await storage.getUser(a.id))?.beanBalance).toBe(0);
  });
});

// The person who had just sent a challenge was told "GentleBear47 challenged
// you" and "has played" (three-way launch test, 2026-12-25): every duel awaiting
// a player carried the status "they're waiting", whoever had started it.
describe("a duel awaiting a player says who started it and who has played", () => {
  it("nobody has played: the challenger sees their own challenge, the other side a challenge received", async () => {
    const a = await createAuthedUser(), b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const mine = (await listDuelsForUserEnriched(a.id)).find(d => d.id === duel.id)!;
    expect(mine).toMatchObject({ uiStatus: "your-turn", meta: "your challenge", youChallenged: true, opponentPlayed: false });
    const theirs = (await listDuelsForUserEnriched(b.id)).find(d => d.id === duel.id)!;
    expect(theirs).toMatchObject({ uiStatus: "your-turn", meta: "challenged you", youChallenged: false, opponentPlayed: false });
  });

  it("\"they're waiting\" only once the other side has finished", async () => {
    const a = await createAuthedUser(), b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    const theirs = (await listDuelsForUserEnriched(b.id)).find(d => d.id === duel.id)!;
    expect(theirs).toMatchObject({ uiStatus: "your-turn", meta: "they're waiting", youChallenged: false, opponentPlayed: true });
    const mine = (await listDuelsForUserEnriched(a.id)).find(d => d.id === duel.id)!;
    expect(mine).toMatchObject({ uiStatus: "waiting", meta: "your run is in", youChallenged: true, opponentPlayed: false });
  });
});
