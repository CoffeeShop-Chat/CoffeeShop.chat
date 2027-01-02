import { and, eq, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "./db";
import {
  users,
  friendships,
  ignoredUsers,
  userFavorites,
  duels,
  duelParticipants,
  duelAnswers,
  userGameStats,
  userCategoryStats,
  beanTransactions,
  userReports,
  postReports,
  supportBugReports,
  supportFeatureRequests,
  deviceTokens,
} from "@shared/schema";

/**
 * The parts of a person's own data export beyond profile, posts and messages
 * (`storage.exportUserData`). Until 2026-12-30 the export left these out while
 * the help bot said it held "everything".
 *
 * Rules for every block here:
 * - Explicit columns only, so a column added later is not exported by accident.
 * - Only what the person did or owns. Nothing another person did about them:
 *   no ratings received, no reports about them, no moderator notes, no
 *   reviewer ids. Those go through a written request (Privacy Policy §7).
 * - Never something the product deliberately keeps from the person, and never
 *   something untrue. A friend request they sent is "accepted" or "not
 *   accepted": the file does not say whether the other person declined it or
 *   has not answered (the decline is silent on purpose), and it says so.
 * - Never a credential: the push token itself stays out.
 */
export const FRIENDS_NOTE =
  'A request you sent is listed as "accepted" or "not accepted". This file does not say whether a request that was not accepted was declined or is still unanswered.';

export async function exportExtras(userId: string) {
  const other = alias(users, "other");

  const friendRows = await db
    .select({
      requesterId: friendships.requesterId,
      addresseeId: friendships.addresseeId,
      status: friendships.status,
      createdAt: friendships.createdAt,
      respondedAt: friendships.respondedAt,
      otherUsername: other.username,
    })
    .from(friendships)
    .innerJoin(other, or(
      and(eq(friendships.requesterId, userId), eq(other.id, friendships.addresseeId)),
      and(eq(friendships.addresseeId, userId), eq(other.id, friendships.requesterId)),
    ))
    .where(or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId)));

  const friends = friendRows.map((row) => {
    const sent = row.requesterId === userId;
    const accepted = row.status === "accepted";
    const otherId = sent ? row.addresseeId : row.requesterId;
    // Not a request: who ended the friendship is in who the row stops from asking.
    if (row.status === "removed") {
      return {
        userId: otherId, username: row.otherUsername, direction: null,
        status: sent ? "friendship ended" : "removed by you",
        requestedAt: null, respondedAt: sent ? null : row.respondedAt,
      };
    }
    return {
      userId: otherId,
      username: row.otherUsername,
      direction: sent ? "sent" : "received",
      // One value for "no answer yet" and "declined": see FRIENDS_NOTE.
      status: sent && !accepted ? "not accepted" : row.status,
      requestedAt: row.createdAt,
      respondedAt: sent && !accepted ? null : row.respondedAt,
    };
  });

  const ignoredPeople = await db
    .select({ userId: ignoredUsers.ignoredUserId, username: users.username, since: ignoredUsers.createdAt })
    .from(ignoredUsers)
    .innerJoin(users, eq(users.id, ignoredUsers.ignoredUserId))
    .where(eq(ignoredUsers.userId, userId));

  const favourites = await db
    .select({ userId: userFavorites.favoriteUserId, username: users.username, since: userFavorites.createdAt })
    .from(userFavorites)
    .innerJoin(users, eq(users.id, userFavorites.favoriteUserId))
    .where(eq(userFavorites.userId, userId));

  const duelRows = await db
    .select({
      duelId: duels.id,
      category: duels.category,
      status: duels.status,
      challengerId: duels.challengerId,
      opponentId: duels.opponentId,
      winnerId: duels.winnerId,
      isBotOpponent: duels.isBotOpponent,
      createdAt: duels.createdAt,
      completedAt: duels.completedAt,
      score: duelParticipants.score,
      finishedAt: duelParticipants.finishedAt,
      ratingBefore: duelParticipants.ratingBefore,
      ratingAfter: duelParticipants.ratingAfter,
    })
    .from(duelParticipants)
    .innerJoin(duels, eq(duels.id, duelParticipants.duelId))
    .where(eq(duelParticipants.userId, userId));

  const played = duelRows.map((row) => ({
    duelId: row.duelId,
    category: row.category,
    status: row.status,
    youChallenged: row.challengerId === userId,
    opponentId: row.challengerId === userId ? row.opponentId : row.challengerId,
    opponentIsBot: row.isBotOpponent,
    // Your side only: the other player's score is theirs.
    yourScore: row.score,
    outcome: row.winnerId ? (row.winnerId === userId ? "won" : "lost") : row.status === "completed" ? "draw" : null,
    yourRatingBefore: row.ratingBefore,
    yourRatingAfter: row.ratingAfter,
    createdAt: row.createdAt,
    youFinishedAt: row.finishedAt,
    completedAt: row.completedAt,
  }));

  const answers = await db
    .select({
      duelId: duelAnswers.duelId,
      questionId: duelAnswers.questionId,
      selectedAnswer: duelAnswers.selectedAnswer,
      isCorrect: duelAnswers.isCorrect,
      answeredAt: duelAnswers.answeredAt,
      pointsAwarded: duelAnswers.pointsAwarded,
    })
    .from(duelAnswers)
    .where(eq(duelAnswers.userId, userId));

  const [stats] = await db
    .select({
      rating: userGameStats.glickoRating,
      wins: userGameStats.wins,
      losses: userGameStats.losses,
      draws: userGameStats.draws,
      currentWinStreak: userGameStats.currentWinStreak,
      bestWinStreak: userGameStats.bestWinStreak,
      totalDuels: userGameStats.totalDuels,
    })
    .from(userGameStats)
    .where(eq(userGameStats.userId, userId));

  const categories = await db
    .select({
      interest: userCategoryStats.interest,
      answerCount: userCategoryStats.answerCount,
      correctCount: userCategoryStats.correctCount,
      duelsPlayed: userCategoryStats.duelsPlayed,
      lastQualifyingDuelAt: userCategoryStats.lastQualifyingDuelAt,
    })
    .from(userCategoryStats)
    .where(eq(userCategoryStats.userId, userId));

  const beanLedger = await db
    .select({
      amount: beanTransactions.amount,
      reason: beanTransactions.reason,
      refType: beanTransactions.refType,
      refId: beanTransactions.refId,
      balanceAfter: beanTransactions.balanceAfter,
      createdAt: beanTransactions.createdAt,
    })
    .from(beanTransactions)
    .where(eq(beanTransactions.userId, userId));

  const reportsAboutPeople = await db
    .select({
      reportedUserId: userReports.reportedUserId,
      reasons: userReports.reasons,
      customReason: userReports.customReason,
      context: userReports.contextType,
      createdAt: userReports.createdAt,
      status: userReports.status,
    })
    .from(userReports)
    .where(eq(userReports.reporterId, userId));

  const reportsAboutPosts = await db
    .select({
      postId: postReports.postId,
      reasons: postReports.reasons,
      customReason: postReports.customReason,
      createdAt: postReports.createdAt,
      status: postReports.status,
    })
    .from(postReports)
    .where(eq(postReports.reporterId, userId));

  const bugReports = await db
    .select({
      description: supportBugReports.description,
      status: supportBugReports.status,
      createdAt: supportBugReports.createdAt,
      resolvedAt: supportBugReports.resolvedAt,
    })
    .from(supportBugReports)
    .where(eq(supportBugReports.userId, userId));

  const featureRequests = await db
    .select({
      description: supportFeatureRequests.description,
      status: supportFeatureRequests.status,
      createdAt: supportFeatureRequests.createdAt,
      completedAt: supportFeatureRequests.completedAt,
    })
    .from(supportFeatureRequests)
    .where(eq(supportFeatureRequests.userId, userId));

  const devices = await db
    .select({
      platform: deviceTokens.platform,
      deviceInfo: deviceTokens.deviceInfo,
      isActive: deviceTokens.isActive,
      registeredAt: deviceTokens.createdAt,
      updatedAt: deviceTokens.updatedAt,
    })
    .from(deviceTokens)
    .where(eq(deviceTokens.userId, userId));

  return {
    friends,
    friendsNote: FRIENDS_NOTE,
    ignoredPeople,
    favourites,
    duels: { played, answers, stats: stats ?? null, categories },
    // Amounts are in hundredths of a Bean, as stored.
    beanLedger,
    reportsYouMade: { aboutPeople: reportsAboutPeople, aboutPosts: reportsAboutPosts },
    supportRequests: { bugReports, featureRequests },
    notificationDevices: devices,
  };
}
