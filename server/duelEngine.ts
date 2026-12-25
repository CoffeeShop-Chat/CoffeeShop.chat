import { isAttestationConfigured } from "./attestation";
import { contactPaused } from "./safetyReview";
import { storage } from "./storage";
import { DUEL_QUESTION_COUNT, DUEL_TURN_WINDOW_MS, DUEL_MAX_OPEN_PER_OPPONENT } from "./duelConfig";
import { computeAnswerBreakdown, currentRules, legacyRules } from "./duelScoring";
import { settleDuelRatings, type RatingState } from "./glickoRating";
import { creditDuelEarnings } from "./beanEarning";
import { groupCategoryDeltas, type CategoryStatDelta } from "./badges";
import type { Duel } from "@shared/schema";

// Known Phase-1 limitations (deferred, tracked for a later phase):
//  - revealNextQuestion re-shuffles options on re-reveal (cosmetic; scoring is by value).
//  - The 'active' status value is reserved but not yet set.

export interface CreateDuelInput {
  challengerId: string;
  opponentId: string | null;
  category: string | null;
  isBotOpponent: boolean;
}

/** A human challenge refused because one side blocked the other. Same words as an unknown id, so a block is not revealed. */
export class DuelOpponentUnavailableError extends Error {
  constructor() { super("Opponent not found"); this.name = "DuelOpponentUnavailableError"; }
}

/** A restricted account may only play the DuelBot until the restriction ends. */
export class DuelRestrictedError extends Error {
  constructor() { super("Your account is restricted right now, so you can only play DuelBot."); this.name = "DuelRestrictedError"; }
}

export async function createDuel(input: CreateDuelInput): Promise<Duel> {
  // A challenge to a person must respect blocks in both directions and the
  // challenger's moderation restriction (every challenge pushes a notification
  // that carries the challenger's username).
  if (input.opponentId && !input.isBotOpponent) {
    if (await storage.getActiveRestriction(input.challengerId)) {
      throw new DuelRestrictedError();
    }
    if (await contactPaused(input.opponentId)
      || await storage.isUserIgnored(input.opponentId, input.challengerId)
      || await storage.isUserIgnored(input.challengerId, input.opponentId)) {
      throw new DuelOpponentUnavailableError();
    }
  }
  // Anti-spam: cap how many open (non-terminal) duels one challenger can stack
  // against the same human opponent. Bot/practice duels are exempt.
  if (input.opponentId && !input.isBotOpponent) {
    const open = await storage.countOpenDuelsBetween(input.challengerId, input.opponentId);
    if (open >= DUEL_MAX_OPEN_PER_OPPONENT) {
      throw new Error("Too many pending duels with this player");
    }
  }
  const challengerInterests = await storage.getUserInterests(input.challengerId);
  const categories = input.category ? [input.category] : challengerInterests;
  // An explicitly requested category is strict: never backfill off-category. An
  // interest-derived set keeps the global backfill so thin-interest users can
  // still start a duel.
  const questionIds = await storage.pickDuelQuestionIds(categories, DUEL_QUESTION_COUNT, input.challengerId, { strictCategory: !!input.category, opponentId: input.isBotOpponent ? null : input.opponentId });
  if (questionIds.length < DUEL_QUESTION_COUNT) {
    throw new Error(input.category
      ? "Not enough trivia questions in this category to start a duel"
      : "Not enough trivia questions available to start a duel");
  }
  // Resolve participants' starting ratings first (idempotent reads/creates, so
  // safe outside the transaction), then create the duel + both participant rows
  // atomically so a failure can't leave a half-seeded duel.
  const challengerStats = await storage.getOrCreateUserGameStats(input.challengerId);
  const participants: { userId: string; ratingBefore: number }[] = [
    { userId: input.challengerId, ratingBefore: challengerStats.glickoRating },
  ];
  if (input.opponentId) {
    const oppStats = await storage.getOrCreateUserGameStats(input.opponentId);
    participants.push({ userId: input.opponentId, ratingBefore: oppStats.glickoRating });
  }
  const duel = await storage.createDuelWithParticipants({
    duel: {
      challengerId: input.challengerId,
      opponentId: input.opponentId,
      category: input.category,
      questionIds,
      scoringRules: currentRules,
      status: "pending",
      isBotOpponent: input.isBotOpponent,
      winnerId: null,
      expiresAt: new Date(Date.now() + DUEL_TURN_WINDOW_MS),
    },
    participants,
  });
  for (const qid of questionIds) { await storage.recordQuestionSeen(input.challengerId, qid); }
  return duel;
}

export interface RevealedQuestion {
  index: number; total: number; questionId: string;
  question: string; options: string[]; timerMs: number;
  difficulty: string; interest: string;
  remainingMs: number;
}

export async function revealNextQuestion(duelId: string, userId: string, verified = false): Promise<RevealedQuestion | null> {
  const duel = await storage.getDuel(duelId);
  if (!duel) throw new Error("Duel not found");
  // A terminal duel has no next question — don't reveal (or create reveal rows /
  // start a timer that can never score) on a completed/expired duel.
  if (duel.status === "completed" || duel.status === "expired") return null;
  const answers = await storage.getDuelAnswers(duelId, userId);
  const seen = new Map(answers.map(a => [a.questionId, a]));
  let targetIndex = -1;
  for (let i = 0; i < duel.questionIds.length; i++) {
    const existing = seen.get(duel.questionIds[i]);
    if (!existing || existing.answeredAt == null) { targetIndex = i; break; }
  }
  if (targetIndex === -1) return null;
  const questionId = duel.questionIds[targetIndex];
  const q = await storage.getTriviaQuestion(questionId);
  if (!q) throw new Error("Frozen duel question missing");
  const now = new Date();
  const existing = seen.get(questionId);
  let revealedAt = existing?.serverRevealedAt ?? now;
  // A re-open from an unverified client also makes this run casual.
  if (!existing || !verified) {
    const inserted = await storage.recordDuelAnswer({
      duelId, userId, questionId,
      selectedAnswer: "", isCorrect: false,
      serverRevealedAt: now, answeredAt: null, pointsAwarded: 0,
    }, { first: targetIndex === 0, verified });
    if (!inserted && !existing) {
      // A concurrent reveal established the authoritative start time.
      const original = (await storage.getDuelAnswers(duelId, userId)).find(a => a.questionId === questionId);
      if (original) revealedAt = original.serverRevealedAt;
    }
    if (inserted && !duel.isBotOpponent && userId === duel.opponentId) {
      await storage.recordQuestionSeen(userId, questionId);
    }
  }
  const options = shuffle([q.correctAnswer, ...((q.wrongAnswers as string[]) ?? [])]);
  const { timerMs } = duel.scoringRules ?? legacyRules;
  const remainingMs = Math.max(0, timerMs - Math.max(0, Date.now() - revealedAt.getTime()));
  return { index: targetIndex, total: duel.questionIds.length, questionId, question: q.question, options, timerMs, remainingMs, difficulty: q.difficulty, interest: q.interest };
}

export interface SubmitResult {
  duplicate?: boolean; timedOut?: boolean;
  accepted: boolean; isCorrect: boolean; pointsAwarded: number; runComplete: boolean;
  // Breakdown of pointsAwarded so the client can show "{base} base + {bonus}
  // speed bonus · {secondsLeft}s left". All zero on a wrong/timeout/rejected submit.
  basePoints: number; speedBonus: number; secondsLeft: number;
  // The correct answer for the just-answered question. Safe to reveal: the player
  // has locked their answer (the unique constraint prevents re-answering). Empty
  // string when the submit is rejected.
  correctAnswer: string;
}

const rejected: SubmitResult = {
  accepted: false, isCorrect: false, pointsAwarded: 0, runComplete: false,
  basePoints: 0, speedBonus: 0, secondsLeft: 0, correctAnswer: "",
};

export async function submitAnswer(duelId: string, userId: string, questionId: string, selectedAnswer: string, verified = false): Promise<SubmitResult> {
  const duel = await storage.getDuel(duelId);
  if (!duel) return rejected;
  const rules = duel.scoringRules ?? legacyRules;
  const { timerMs } = rules;
  const answers = await storage.getDuelAnswers(duelId, userId);
  const revealRow = answers.find(a => a.questionId === questionId);
  if (revealRow && revealRow.answeredAt != null) {
    // Duplicate submission (client retry after a lost response) — idempotent
    // return of the committed result, checked before the completed/expired
    // status guard below so a retry of the LAST question after auto-finalize
    // still reconciles instead of falling into the generic rejected shape.
    const msElapsed = revealRow.answeredAt.getTime() - revealRow.serverRevealedAt.getTime();
    const { points, basePoints, speedBonus } = computeAnswerBreakdown(revealRow.isCorrect, msElapsed, timerMs, rules);
    const secondsLeft = points > 0 ? Math.max(0, Math.round((timerMs - Math.max(0, msElapsed)) / 1000)) : 0;
    const answeredCount = answers.filter(a => a.answeredAt != null).length;
    const runComplete = answeredCount >= duel.questionIds.length;
    const dupQ = await storage.getTriviaQuestion(questionId);
    return {
      accepted: true, duplicate: true, timedOut: msElapsed > timerMs || revealRow.selectedAnswer === "__timeout__", isCorrect: revealRow.isCorrect, pointsAwarded: revealRow.pointsAwarded || 0,
      runComplete, basePoints, speedBonus, secondsLeft, correctAnswer: dupQ?.correctAnswer ?? "",
    };
  }
  if (!revealRow) return rejected;
  if (duel.status === "completed" || duel.status === "expired") return rejected;
  const q = await storage.getTriviaQuestion(questionId);
  if (!q) return rejected;
  const now = new Date();
  const msElapsed = now.getTime() - revealRow.serverRevealedAt.getTime();
  const timedOut = msElapsed > timerMs || selectedAnswer === "__timeout__";
  const isCorrect = !timedOut && selectedAnswer.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase();
  const { points, basePoints, speedBonus } = computeAnswerBreakdown(isCorrect, msElapsed, timerMs, rules);
  // Whole seconds left on the timer when the answer landed (only meaningful for a scoring answer).
  const secondsLeft = points > 0 ? Math.max(0, Math.round((timerMs - Math.max(0, msElapsed)) / 1000)) : 0;
  const finalized = await storage.finalizeDuelAnswer(duelId, userId, questionId, {
    selectedAnswer: selectedAnswer.slice(0, 500), isCorrect, answeredAt: now, pointsAwarded: points,
  }, verified);
  if (!finalized) return rejected;
  const all = await storage.getDuelAnswers(duelId, userId);
  const total = all.reduce((s, a) => s + (a.pointsAwarded || 0), 0);
  const answeredCount = all.filter(a => a.answeredAt != null).length;
  const runComplete = answeredCount >= duel.questionIds.length;
  await storage.updateDuelParticipant(duelId, userId, { score: total, finishedAt: runComplete ? now : null });
  if (runComplete) { await finalizeDuelIfReady(duelId); }
  return { accepted: true, timedOut, isCorrect, pointsAwarded: points, runComplete, basePoints, speedBonus, secondsLeft, correctAnswer: q.correctAnswer };
}

export interface FinalizeResult { finalized: boolean; winnerId: string | null; }

export async function finalizeDuelIfReady(duelId: string): Promise<FinalizeResult> {
  const duel = await storage.getDuel(duelId);
  if (!duel) throw new Error("Duel not found");
  // Idempotent: a duel already settled to "completed" reports success so a
  // redundant call (e.g. after submitAnswer auto-finalized on the last answer)
  // still observes finalization. "expired" duels were closed as no-contest and
  // are never "finalized".
  if (duel.status === "completed") {
    return { finalized: true, winnerId: duel.winnerId ?? null };
  }
  if (duel.status === "expired") {
    return { finalized: false, winnerId: duel.winnerId ?? null };
  }
  if (!duel.opponentId) return { finalized: false, winnerId: null };
  const parts = await storage.getDuelParticipants(duelId);
  const challenger = parts.find(p => p.userId === duel.challengerId);
  const opponent = parts.find(p => p.userId === duel.opponentId);
  const bothDone = challenger?.finishedAt && opponent?.finishedAt;
  if (!bothDone) {
    if (challenger?.finishedAt && duel.status === "pending") {
      await storage.updateDuel(duelId, { status: "awaiting_opponent" });
    }
    return { finalized: false, winnerId: null };
  }
  const aScore = challenger!.score, bScore = opponent!.score;
  const winnerId = aScore === bScore ? null : aScore > bScore ? duel.challengerId : duel.opponentId;
  // Atomically claim the completion. If another concurrent finalize already
  // claimed it, bail without settling so ratings are applied exactly once.
  const claimed = await storage.claimDuelCompletion(duelId, winnerId);
  if (!claimed) return { finalized: true, winnerId };
  if (duel.scoringRules && !duel.isBotOpponent && challenger.earnAttested && opponent.earnAttested) {
    // Category stats ride the same transaction as the rating settlement so a
    // completed duel can never persist ratings without its badge aggregates.
    const categoryStats = groupCategoryDeltas(await storage.getDuelAnswerInterestRows(duelId));
    await settleAndPersistRatings(duelId, duel.challengerId, duel.opponentId, aScore, bScore, categoryStats);
    await creditDuelEarnings(duelId, winnerId);
  } else if (!duel.isBotOpponent) {
    // Category badges track human play independently of competitive rating.
    await storage.upsertUserCategoryStats(groupCategoryDeltas(await storage.getDuelAnswerInterestRows(duelId)));
  }
  return { finalized: true, winnerId };
}

async function settleAndPersistRatings(
  duelId: string, aId: string, bId: string, aScore: number, bScore: number,
  categoryStats: CategoryStatDelta[] = [],
) {
  const aStats = await storage.getOrCreateUserGameStats(aId);
  const bStats = await storage.getOrCreateUserGameStats(bId);
  const aState: RatingState = { rating: aStats.glickoRating, rd: aStats.glickoRd, volatility: aStats.glickoVolatility };
  const bState: RatingState = { rating: bStats.glickoRating, rd: bStats.glickoRd, volatility: bStats.glickoVolatility };
  const outcome = aScore === bScore ? "draw" : aScore > bScore ? "a" : "b";
  const settled = settleDuelRatings(aState, bState, outcome);
  const aWon = outcome === "a", bWon = outcome === "b", draw = outcome === "draw";
  const aRatingAfter = Math.round(settled.a.rating);
  const bRatingAfter = Math.round(settled.b.rating);
  // Snapshot the pre/post rating onto the participant rows (so the result screen
  // and duel list can show this duel's delta) AND update both players' stats —
  // all in one transaction so a completed duel never persists a partial settlement.
  await storage.persistDuelSettlement({
    duelId,
    categoryStats,
    a: {
      userId: aId,
      participant: { ratingBefore: aStats.glickoRating, ratingAfter: aRatingAfter },
      stats: {
        glickoRating: aRatingAfter, glickoRd: Math.round(settled.a.rd), glickoVolatility: settled.a.volatility,
        wins: aStats.wins + (aWon ? 1 : 0), losses: aStats.losses + (bWon ? 1 : 0), draws: aStats.draws + (draw ? 1 : 0),
        currentWinStreak: aWon ? aStats.currentWinStreak + 1 : 0,
        bestWinStreak: aWon ? Math.max(aStats.bestWinStreak, aStats.currentWinStreak + 1) : aStats.bestWinStreak,
        totalDuels: aStats.totalDuels + 1,
      },
    },
    b: {
      userId: bId,
      participant: { ratingBefore: bStats.glickoRating, ratingAfter: bRatingAfter },
      stats: {
        glickoRating: bRatingAfter, glickoRd: Math.round(settled.b.rd), glickoVolatility: settled.b.volatility,
        wins: bStats.wins + (bWon ? 1 : 0), losses: bStats.losses + (aWon ? 1 : 0), draws: bStats.draws + (draw ? 1 : 0),
        currentWinStreak: bWon ? bStats.currentWinStreak + 1 : 0,
        bestWinStreak: bWon ? Math.max(bStats.bestWinStreak, bStats.currentWinStreak + 1) : bStats.bestWinStreak,
        totalDuels: bStats.totalDuels + 1,
      },
    },
  });
}

export async function expireStaleDuels(): Promise<number> {
  const now = new Date();
  const stale = await storage.getExpiredActiveDuels(now);
  let expired = 0;
  for (const duel of stale) {
    const winnerId = await forfeitWinnerForExpiry(duel);
    // Compute badge aggregates BEFORE claiming the expiry so they ride the same
    // transaction as the status flip (answered rows don't change when a duel
    // goes terminal). Spec: expiry counts whatever was actually answered — the
    // finisher's rows on a forfeit; nothing for the ghosting player. Bot/
    // opponentless duels never earn badges. expireDuelIfActive applies the
    // deltas only if this call wins the expiry race, so no double-count.
    const categoryStats = (!duel.isBotOpponent && duel.opponentId)
      ? groupCategoryDeltas(await storage.getDuelAnswerInterestRows(duel.id))
      : [];
    const row = await storage.expireDuelIfActive(duel.id, winnerId, categoryStats);
    if (row) expired++;
  }
  return expired;
}

/**
 * On expiry, the player who completed their run while the other ghosted gets a
 * forfeit *win* (outcome only — ratings/stats stay untouched, set by the caller).
 * Returns the sole finisher's id, or null for a genuine no-contest (neither or
 * both finished). Bot/practice duels never award a forfeit.
 */
async function forfeitWinnerForExpiry(duel: Duel): Promise<string | null> {
  if (duel.isBotOpponent || !duel.opponentId) return null;
  const parts = await storage.getDuelParticipants(duel.id);
  const finishers = parts.filter(p => p.finishedAt != null);
  return finishers.length === 1 ? finishers[0].userId : null;
}

export interface DuelResultAnswer { questionId: string; question: string; correctAnswer: string; yourAnswer: string | null; yourCorrect: boolean; yourPoints: number; opponentCorrect: boolean; opponentPoints: number; }
export interface DuelResult {
  ready: boolean;          // false until the duel is terminal (completed/expired)
  status: string;
  outcome: "won" | "lost" | "draw" | "pending"; // from the viewer's perspective
  yourScore: number;
  opponentScore: number;
  opponentUsername: string | null;
  opponentId: string | null; // human opponent's user id; null for a bot opponent
  isBotOpponent: boolean;
  winnerId: string | null;
  // The viewer's rating before/after this duel. Only set for completed rated
  // (non-bot) duels; null for bot/expired/in-progress duels.
  yourRatingBefore: number | null;
  yourRatingAfter: number | null;
  answers: DuelResultAnswer[]; // empty until ready; reveals correctAnswer only when ready
}

/**
 * Build the head-to-head result for `viewerId`. Opponent score and correct
 * answers are only revealed once the duel is terminal (completed/expired) so an
 * in-progress opponent can't be scouted and answers stay secret mid-duel.
 */
export async function getDuelResult(duelId: string, viewerId: string): Promise<DuelResult> {
  const duel = await storage.getDuel(duelId);
  if (!duel) throw new Error("Duel not found");
  const opponentId = duel.challengerId === viewerId ? duel.opponentId : duel.challengerId;
  const parts = await storage.getDuelParticipants(duelId);
  const you = parts.find(p => p.userId === viewerId);
  const opp = opponentId ? parts.find(p => p.userId === opponentId) : undefined;
  const terminal = duel.status === "completed" || duel.status === "expired";

  let outcome: DuelResult["outcome"] = "pending";
  if (terminal) {
    if (duel.winnerId === viewerId) outcome = "won";
    else if (duel.winnerId == null) outcome = "draw";
    else outcome = "lost";
  }
  const opponentUser = opponentId ? await storage.getUser(opponentId) : undefined;

  let answers: DuelResultAnswer[] = [];
  if (terminal) {
    const yourAns = await storage.getDuelAnswers(duelId, viewerId);
    const oppAns = opponentId ? await storage.getDuelAnswers(duelId, opponentId) : [];
    const yourByQ = new Map(yourAns.map(a => [a.questionId, a]));
    const oppByQ = new Map(oppAns.map(a => [a.questionId, a]));
    answers = [];
    for (const qid of duel.questionIds) {
      const q = await storage.getTriviaQuestion(qid);
      const ya = yourByQ.get(qid);
      const oa = oppByQ.get(qid);
      answers.push({
        questionId: qid,
        question: q?.question ?? "",
        correctAnswer: q?.correctAnswer ?? "",
        yourAnswer: ya?.answeredAt ? (ya.selectedAnswer ?? null) : null,
        yourCorrect: ya?.isCorrect ?? false,
        yourPoints: ya?.pointsAwarded ?? 0,
        opponentCorrect: oa?.isCorrect ?? false,
        opponentPoints: oa?.pointsAwarded ?? 0,
      });
    }
  }

  return {
    ready: terminal,
    status: duel.status,
    outcome,
    yourScore: you?.score ?? 0,
    opponentScore: terminal ? (opp?.score ?? 0) : 0,
    opponentUsername: opponentUser?.username ?? null,
    // The human opponent's user id (the side of the duel that isn't the viewer);
    // null for bot opponents so the client never offers "add friend" on a bot.
    opponentId: duel.isBotOpponent ? null : (opponentId ?? null),
    isBotOpponent: duel.isBotOpponent,
    winnerId: duel.winnerId ?? null,
    // Rating delta is only meaningful for a completed rated (non-bot) duel that
    // actually settled (ratingAfter is written only then). Bot duels are
    // rating-neutral, so report null even though ratingBefore was seeded.
    yourRatingBefore: !duel.isBotOpponent && you?.ratingAfter != null ? (you?.ratingBefore ?? null) : null,
    yourRatingAfter: !duel.isBotOpponent && you?.ratingAfter != null ? you.ratingAfter : null,
    answers,
  };
}

export interface EnrichedDuel {
  id: string;
  status: string;
  isBotOpponent: boolean;
  opponentUsername: string | null;
  yourScore: number;
  opponentScore: number | null;   // null unless terminal (fairness)
  uiStatus: "your-turn" | "waiting" | "won" | "lost" | "draw" | "expired";
  meta: string;                    // e.g. "rated · +18", "practice", "your run is in", "they're waiting"
  youChallenged: boolean;          // true when this user started the duel
  opponentPlayed: boolean;         // the other side has finished their run
  createdAt: Date | null;
  expiresAt: Date | null;          // the server's window (DUEL_TURN_WINDOW_HOURS); clients show the time left
}

/**
 * How many duels are awaiting THIS user's action — non-terminal duels where the
 * user hasn't finished their run (the same condition that renders as uiStatus
 * "your-turn"). Feeds the Duels-tab notification badge, mirroring the Chat tab's
 * unread count. Cheap: no full enrichment, just status + the user's participant.
 */
export async function countDuelsAwaitingUser(userId: string): Promise<number> {
  const duels = await storage.listDuelsForUser(userId);
  let count = 0;
  for (const d of duels) {
    if (d.status === "completed" || d.status === "expired") continue;
    const parts = await storage.getDuelParticipants(d.id);
    const you = parts.find((p) => p.userId === userId);
    if (you && !you.finishedAt) count++;
  }
  return count;
}

export async function listDuelsForUserEnriched(userId: string): Promise<EnrichedDuel[]> {
  const duels = await storage.listDuelsForUser(userId);
  const out: EnrichedDuel[] = [];
  for (const d of duels) {
    const opponentId = d.challengerId === userId ? d.opponentId : d.challengerId;
    const parts = await storage.getDuelParticipants(d.id);
    const you = parts.find(p => p.userId === userId);
    const opp = opponentId ? parts.find(p => p.userId === opponentId) : undefined;
    const opponentUser = opponentId ? await storage.getUser(opponentId) : undefined;
    const terminal = d.status === "completed" || d.status === "expired";

    let uiStatus: EnrichedDuel["uiStatus"];
    if (d.status === "expired") uiStatus = "expired";
    else if (d.status === "completed") uiStatus = d.winnerId === userId ? "won" : d.winnerId == null ? "draw" : "lost";
    else if (you?.finishedAt) uiStatus = "waiting";       // you played, opponent hasn't
    else uiStatus = "your-turn";                          // you still need to play

    let meta = "";
    if (d.isBotOpponent) meta = "practice";
    else if (terminal && you) {
      // Only show a delta when both pre/post ratings are recorded for this duel
      // (rows finalized before rating snapshots were persisted have a null
      // ratingAfter — show a neutral "rated" rather than a bogus delta).
      if (you.ratingBefore != null && you.ratingAfter != null) {
        const delta = you.ratingAfter - you.ratingBefore;
        meta = `rated · ${delta >= 0 ? "+" : ""}${delta}`;
      } else {
        meta = d.status === "completed" && d.scoringRules && you.earnAttested && opp?.earnAttested ? "rated" : "casual";
      }
    } else if (uiStatus === "waiting") meta = "your run is in";
    // "they're waiting" only when the other side really has played. It used to be
    // said of every duel awaiting this user, so the person who had just sent a
    // challenge was told the opponent "has played" (launch test, 2026-12-25).
    else if (uiStatus === "your-turn") {
      meta = opp?.finishedAt ? "they're waiting" : d.challengerId === userId ? "your challenge" : "challenged you";
    }

    out.push({
      id: d.id,
      status: d.status,
      isBotOpponent: d.isBotOpponent,
      opponentUsername: opponentUser?.username ?? null,
      yourScore: you?.score ?? 0,
      opponentScore: terminal ? (opp?.score ?? 0) : null,
      uiStatus,
      meta,
      youChallenged: d.challengerId === userId,
      opponentPlayed: !!opp?.finishedAt,
      createdAt: d.createdAt ?? null,
      expiresAt: d.expiresAt ?? null,
    });
  }
  return out;
}

export interface DuelDetail {
  id: string; status: string; isBotOpponent: boolean;
  playMode: "choose" | "verified" | "casual";
  you: { rating: number; finished: boolean };
  opponent: { username: string | null; isBot: boolean; rating: number; finished: boolean } | null;
}
export async function getDuelDetail(duelId: string, viewerId: string): Promise<DuelDetail> {
  const duel = await storage.getDuel(duelId);
  if (!duel) throw new Error("Duel not found");
  const opponentId = duel.challengerId === viewerId ? duel.opponentId : duel.challengerId;
  const parts = await storage.getDuelParticipants(duelId);
  const you = parts.find(p => p.userId === viewerId);
  const opp = opponentId ? parts.find(p => p.userId === opponentId) : undefined;
  const yourStats = await storage.getOrCreateUserGameStats(viewerId);
  let playMode: DuelDetail["playMode"] = "casual";
  if (duel.scoringRules && isAttestationConfigured() && !duel.isBotOpponent && !you?.finishedAt && opp &&
      (!opp.finishedAt || opp.earnAttested) && duel.status !== "expired") {
    if (you?.earnAttested) playMode = "verified";
    else if (!(await storage.getDuelAnswers(duelId, viewerId)).length) playMode = "choose";
  }
  let opponent: DuelDetail["opponent"] = null;
  if (opponentId) {
    const u = await storage.getUser(opponentId);
    const oppStats = await storage.getOrCreateUserGameStats(opponentId);
    opponent = {
      username: u?.username ?? null,
      isBot: duel.isBotOpponent,
      rating: oppStats.glickoRating,
      finished: !!opp?.finishedAt,
    };
  }
  return {
    id: duel.id, status: duel.status, isBotOpponent: duel.isBotOpponent,
    playMode,
    you: { rating: yourStats.glickoRating, finished: !!you?.finishedAt },
    opponent,
  };
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
