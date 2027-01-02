import { activeIncident } from "./lockdownPolicy";
import { safeDbError } from "./logger";
import { rankFaqs } from "./supportSearch";
import {sessionTools} from "./permissionQueries";
import type {TemporaryTool} from "@shared/adminPermissions";
import { withinModeratorDeadlines } from "./inactivityPolicy";
import {liveAdminSession} from "./sessionClock";
import { connected } from "./moderationConflicts";
import {recordExecution} from "./corrections";
import { exportExtras } from "./exportExtras";
import {
  users,
  beanTransactions,
  posts,
  postComments,
  postLikes,
  messages,
  anonymousSessions,
  userInterests,
  ignoredUsers,
  closedInboxes,
  chatDismissals,
  userFavorites,
  userRatings,
  userReports,
  postReports,
  csrfTokens,
  rateLimits,
  admins,
  bannedUsers,
  ipBans,
  adminActionLogs,
  staffAlerts,
  adminSessions,
  adminPasswordResetTokens,
  userCredentials,
  magicLinkTokens,
  botUsers,
  triviaQuestions,
  triviaGameSessions,
  triviaAnswers,
  supportFaqEntries,
  supportBugReports,
  supportFeatureRequests,
  duels,
  duelParticipants,
  duelAnswers,
  userGameStats,
  userQuestionHistory,
  appAttestKeys,
  appAttestChallenges,
  deviceTokens,
  friendships,
  reportEvidence,
  moderationActions,
  userCategoryStats,
  inviteRequests,
  type UserCategoryStats,
  type ReportEvidence,
  type InsertReportEvidence,
  type ModerationAction,
  type InsertModerationAction,
  type Friendship,
  type Duel,
  type InsertDuel,
  type DuelParticipant,
  type DuelAnswer,
  type UserGameStats,
  type User,
  type InsertUser,
  type UpsertUser,
  type UserInterest,
  type InsertUserInterest,
  type Post,
  type InsertPost,
  type PostComment,
  type InsertPostComment,
  type PostCommentWithAuthor,
  type Message,
  type InsertMessage,
  type AnonymousSession,
  type InsertAnonymousSession,
  type IgnoredUser,
  type InsertIgnoredUser,
  type UserFavorite,
  type InsertUserFavorite,
  type UserRating,
  type InsertUserRating,
  type UserReport,
  type InsertUserReport,
  type PostReport,
  type InsertPostReport,
  type Admin,
  type InsertAdmin,
  type BannedUser,
  type InsertBannedUser,
  type IpBan,
  type AdminActionLog,
  type InsertAdminActionLog,
  type AdminSession,
  type InsertAdminSession,
  type AdminPasswordResetToken,
  type InsertAdminPasswordResetToken,
  type UserCredential,
  type InsertUserCredential,
  type MagicLinkToken,
  type InsertMagicLinkToken,
  type CsrfToken,
  type InsertCsrfToken,
  type RateLimit,
  type InsertRateLimit,
  type BotUser,
  type InsertBotUser,
  type TriviaQuestion,
  type InsertTriviaQuestion,
  type TriviaGameSession,
  type InsertTriviaGameSession,
  type TriviaAnswer,
  type InsertTriviaAnswer,
  type SupportFaqEntry,
  type InsertSupportFaqEntry,
  type SupportBugReport,
  type InsertSupportBugReport,
  type SupportFeatureRequest,
  type InsertSupportFeatureRequest,
  type SupportBugReportWithUser,
  type SupportFeatureRequestWithUser,
  type UserWithInterests,
  type PostWithAuthor,
  type Conversation,
  type UserReportWithUsers,
  type PostReportWithDetails,
  type AdminRole,
  INTERESTS
} from "@shared/schema";
import { db } from './db';
import { bothContactCasesOpen } from "./contactReviewQueries";
import { contactLimitReason, evasionReason } from "@shared/moderation";
import { activeEvasionRestriction } from "./banEvasion";
import { alias } from "drizzle-orm/pg-core";
import { sessionCache } from './sessionCache';

/** A single conversation returns at most this many of its latest messages. */
export const CONVERSATION_HISTORY_LIMIT = 500;
import { type SQL, eq, and, asc, desc, sql, ne, inArray, notInArray, lt, lte, or, gt, gte, isNull, isNotNull, ilike, count, getTableColumns } from 'drizzle-orm';
import { randomUUID, randomBytes, timingSafeEqual, createHash, createHmac } from "crypto";
import { hashQuestion } from './triviaDeduplication';
import { hasProAccess } from './entitlements';
import { snapCoord, distanceKm, discoveryBoundingBox, DISCOVERY_CANDIDATE_CAP } from './locationPrivacy';
import { isNewcomer } from './discoveryOrder';
import { RecentDiscovery, windowCandidates, WINDOW_SIZE, type CandidateRow, type RecentRow } from "./recentDiscovery";
import { shouldRefreshLastActive } from './lastActive';
import { applyBeanDelta, PRO_PLAN_COST_CB, PRO_PLAN_DAYS } from "./beanLedger";
import type { CategoryStatDelta } from "./badges";

// Security: Round coordinates to ~1.1km precision for privacy protection
// 0.01 degrees ≈ 1.1 kilometers at the equator (increased from 0.001 for better privacy)
function roundCoordinate(coord: number | null | undefined): number | null {
  if (coord === null || coord === undefined) return null;
  return Math.round(coord * 100) / 100;
}

/** What the admin same-network view shows about an account — never the hash itself. */
export interface SameNetworkUser {
  id: string;
  username: string;
  createdAt: Date | null;
  lastActive: Date | null;
  isBanned: boolean;
}

// Only the fields used by sanitizeUserData. Billing fields are used to
// compute the public badge and are never sent to another account.
const profileColumns = {
  id: users.id, username: users.username, avatarUrl: users.avatarUrl,
  ageRange: users.ageRange, gender: users.gender, bio: users.bio,
  city: users.city, country: users.country, lastActive: users.lastActive,
  showOnlineStatus: users.showOnlineStatus,
  createdAt: users.createdAt, averageRating: users.averageRating,
  ratingCount: users.ratingCount, tier: users.tier, proExpiresAt: users.proExpiresAt,
};
export type ProfileSummary = Pick<User, keyof typeof profileColumns>;
type FeedPost = Pick<Post, 'id' | 'content' | 'userId' | 'createdAt' | 'commentCount' | 'likeCount'> & {
  author: ProfileSummary;
};

export interface DiscoveryCandidate {
  id: string;
  isRegistered: boolean;
  interests: string[];
  isNewcomer: boolean;
  /** Kilometres between two GPS positions, or null when there is nothing to measure
   *  (the viewer or the other person has no GPS position). Server-side only: send
   *  clients the band (`locationPrivacy.distanceBand`), never this number. */
  distance: number | null;
}

export interface IStorage {
  // User methods
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserBySessionToken(token: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<InsertUser>): Promise<User | undefined>;
  getAllUsersWithoutAvatars(): Promise<User[]>;
  getDiscoveryCandidates(viewer: User, radiusKm: number): Promise<DiscoveryCandidate[]>;
  getDiscoveryBots(): Promise<{ type: string; bot: User; interests: string[] }[]>;
  getHiddenUserIds(userId: string): Promise<Set<string>>;
  getDiscoveryProfiles(ids: string[]): Promise<ProfileSummary[]>;
  getMatchCandidates(userId: string, lat: number, lng: number, radiusKm: number): Promise<UserWithInterests[]>;
  updateUserLastActive(id: string, knownLastActive?: Date | string | null): Promise<void>;
  
  // Interest methods
  getUserInterests(userId: string): Promise<string[]>;
  setUserInterests(userId: string, interests: string[]): Promise<void>;
  
  // Anonymous session methods
  finishAnonymousSignup(userId: string, avatarUrl: string, interests: string[], token: string, expiresAt: Date): Promise<void>;
  createAnonymousSession(session: InsertAnonymousSession): Promise<AnonymousSession>;
  getAnonymousSession(token: string): Promise<AnonymousSession | undefined>;
  deleteAnonymousSession(token: string): Promise<void>;
  deleteExpiredAnonymousSessions(): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;
  
  // Post methods
  createPost(post: InsertPost): Promise<Post>;
  publishPost(userId: string, content: string, expected: unknown): Promise<Post | null>;
  getLocalPosts(lat?: number, lng?: number, radiusKm?: number, limit?: number, country?: string, city?: string): Promise<FeedPost[]>;
  getGlobalPosts(limit?: number, onlyPostsWithoutLocation?: boolean): Promise<FeedPost[]>;
  deletePost(postId: string, userId: string): Promise<boolean>;

  // Post like methods
  likePost(postId: string, userId: string): Promise<{ liked: boolean; likeCount: number }>;
  unlikePost(postId: string, userId: string): Promise<{ liked: boolean; likeCount: number }>;
  getLikedPostIds(userId: string, postIds: string[]): Promise<Set<string>>;

  // Post comment methods
  createPostComment(comment: InsertPostComment): Promise<PostComment>;
  getPostComments(postId: string): Promise<PostCommentWithAuthor[]>;
  deletePostComment(commentId: string, userId: string): Promise<boolean>;

  // Message methods
  createMessage(message: InsertMessage): Promise<Message>;
  getConversation(userId1: string, userId2: string): Promise<Message[]>;
  getConversations(userId: string): Promise<Conversation[]>;
  hasConversation(userId1: string, userId2: string): Promise<boolean>;
  /** Marks them read and says how many were newly read. */
  markMessagesAsRead(senderId: string, receiverId: string): Promise<number>;
  getUnreadMessageCount(userId: string): Promise<number>;
  
  // Ignore methods
  ignoreUser(userId: string, ignoredUserId: string): Promise<void>;
  unignoreUser(userId: string, ignoredUserId: string): Promise<void>;
  getIgnoredUsers(userId: string): Promise<string[]>;
  getIgnoredProfiles(userId: string): Promise<Pick<User, "id" | "username" | "avatarUrl">[]>;
  getUsersIgnoringMe(userId: string): Promise<string[]>;
  isUserIgnored(userId: string, targetUserId: string): Promise<boolean>;

  // Favorite methods
  addToFavorites(userId: string, favoriteUserId: string): Promise<void>;
  removeFromFavorites(userId: string, favoriteUserId: string): Promise<void>;
  getFavoriteUsers(userId: string): Promise<string[]>;
  isFavorite(userId: string, targetUserId: string): Promise<boolean>;

  // Rating methods
  submitRating(rating: InsertUserRating): Promise<UserRating | null>;
  canUserRate(raterId: string, ratedUserId: string, conversationPartnerId: string): Promise<boolean>;
  getUserRating(userId: string): Promise<{ rating: number; count: number }>;
  
  // Report methods
  reportUser(reporterId: string, reportedUserId: string): Promise<UserReport>;
  reportUserDetailed(reporterId: string, reportedUserId: string, reasons: string[], customReason?: string | null, timestamp?: string, contextType?: string, blockUser?: boolean): Promise<UserReport>;
  getReportedUsers(reporterId: string): Promise<string[]>;

  // Moderation: evidence capture + enforcement ladder
  captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages?: number): Promise<number>;
  getReportEvidence(reportId: string): Promise<ReportEvidence[]>;
  createModerationAction(action: InsertModerationAction): Promise<ModerationAction>;
  getActiveRestriction(userId: string): Promise<ModerationAction | undefined>;
  getModerationHistory(userId: string): Promise<ModerationAction[]>;
  hasEverMessaged(senderId: string, receiverId: string): Promise<boolean>;
  chattingSince(a: string, b: string): Promise<Date | null>;
  hasSentAtLeast(from: string, to: string, count: number): Promise<boolean>;
  recentTextsTo(senderId: string, receiverId: string, since: Date): Promise<string[]>;
  getActiveIpBan(ipHash: string): Promise<IpBan | undefined>;
  createIpBan(ban: { ipHash: string; reason: string; createdBy: string | null; expiresAt: Date }): Promise<IpBan>;
  deleteIpBan(id: string): Promise<boolean>;
  listIpBans(): Promise<Array<Omit<IpBan, "ipHash"> & { accountCount: number }>>;
  getSignupIpHash(userId: string): Promise<string | null>;
  getUsersBySignupIpHash(ipHash: string, excludeUserId: string, limit?: number): Promise<SameNetworkUser[]>;
  getUsersCreatedBetween(from: Date, to: Date, excludeUserId: string, limit?: number): Promise<SameNetworkUser[]>;
  purgeExpiredReportEvidence(olderThanDays?: number): Promise<number>;

  // CSRF token methods (replaces in-memory storage)
  generateCsrfToken(userId: string, session?: string): Promise<string>;
  validateCsrfToken(userId: string, token: string, session?: string): Promise<boolean>;
  cleanupExpiredCsrfTokens(): Promise<void>;
  
  // Rate limiting methods (replaces in-memory storage)
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean>;
  consumeLimit(key: string, limit: number, windowMs: number): Promise<Date | null>;
  cleanupExpiredRateLimits(): Promise<void>;

  // Admin methods
  getAdminByUserId(userId: string): Promise<Admin | undefined>;
  getAdminByEmail(email: string): Promise<Admin | undefined>;
  getAdminById(adminId: string): Promise<Admin | undefined>;
  createAdmin(admin: InsertAdmin): Promise<Admin>;
  deleteAdmin(userId: string): Promise<void>;
  getAllAdmins(): Promise<Admin[]>;
  updateAdminPassword(adminId: string, passwordHash: string, mustChangePassword?: boolean): Promise<void>;
  incrementAdminFailedLoginAttempts(adminId: string): Promise<void>;
  resetAdminFailedLoginAttempts(adminId: string): Promise<void>;
  lockAdminAccount(adminId: string, lockDuration: number): Promise<void>;
  updateAdminLastLogin(adminId: string): Promise<void>;

  // Admin session methods
  createAdminSession(session: InsertAdminSession): Promise<AdminSession>;
  getAdminSession(token: string): Promise<{ admin: Admin; session: AdminSession; lockdown:string | null; temporary:TemporaryTool[] } | undefined>;
  deleteAdminSession(token: string): Promise<void>;
  deleteAdminSessionsByAdminId(adminId: string): Promise<void>;
  deleteExpiredAdminSessions(): Promise<void>;

  // Admin password reset token methods
  createPasswordResetToken(token: InsertAdminPasswordResetToken): Promise<AdminPasswordResetToken>;
  getPasswordResetToken(token: string): Promise<AdminPasswordResetToken | undefined>;
  markPasswordResetTokenAsUsed(tokenId: string): Promise<void>;
  deleteExpiredPasswordResetTokens(): Promise<void>;

  // User credentials methods (email authentication)
  createUserCredential(credential: InsertUserCredential): Promise<UserCredential>;
  getUserCredentialByEmail(email: string): Promise<UserCredential | undefined>;
  // Case-insensitive lookup (lower(email) = lower(...)). Stored emails are
  // case-preserved; auth flows use the exact-match variant above, this exists
  // only for the invite-request already-registered skip.
  getUserCredentialByEmailInsensitive(email: string): Promise<UserCredential | undefined>;
  getUserCredentialByUserId(userId: string): Promise<UserCredential | undefined>;
  updateUserCredential(userId: string, updates: Partial<InsertUserCredential>): Promise<UserCredential | undefined>;
  verifyUserEmail(userId: string): Promise<boolean>;
  incrementFailedLoginAttempts(userId: string): Promise<void>;
  resetFailedLoginAttempts(userId: string): Promise<void>;
  lockUserAccount(userId: string, lockDurationMinutes: number): Promise<void>;

  // Magic link methods (passwordless authentication)
  createMagicLinkToken(token: InsertMagicLinkToken): Promise<MagicLinkToken>;
  getMagicLinkToken(token: string): Promise<MagicLinkToken | undefined>;
  useMagicLinkToken(token: string): Promise<boolean>;
  deleteExpiredMagicLinkTokens(): Promise<void>;

  // Pro tier methods
  grantPro(userId: string, days: number): Promise<User | undefined>;
  revokePro(userId: string): Promise<User | undefined>;
  redeemPro(userId: string, plan: 'day'|'month'|'year', idempotencyKey: string): Promise<User | undefined>;
  setGhostMode(userId: string, enabled: boolean): Promise<User | undefined>;

  // Ban methods
  banUser(ban: InsertBannedUser): Promise<BannedUser>;
  banUserWithHistory(insertBan: InsertBannedUser, historyMeta: { reason: string; reportId?: string | null; createdBy: string; directDuration?: number | null }): Promise<BannedUser>;
  unbanUser(userId: string): Promise<void>;
  getActiveBan(userId: string): Promise<BannedUser | undefined>;
  getAllBannedUsers(): Promise<BannedUser[]>;

  // Admin action log methods
  logAdminAction(action: InsertAdminActionLog): Promise<AdminActionLog | null>;
  getAdminActions(adminId?: string, limit?: number, offset?: number): Promise<AdminActionLog[]>;

  // Admin-specific query methods
  getAllUsers(limit?: number, offset?: number, searchQuery?: string): Promise<User[]>;
  getAllPosts(limit?: number, offset?: number): Promise<PostWithAuthor[]>;
  getAllReports(status?: string, limit?: number, offset?: number, id?: string): Promise<UserReportWithUsers[]>;
  getReportById(id: string): Promise<UserReportWithUsers | undefined>;
  updateReportStatus(reportId: string, status: string, reviewedBy: string, adminNotes?: string): Promise<void>;
  deletePost(postId: string, userId?: string, adminId?:string): Promise<boolean>;
  deleteUserCompletely(userId: string): Promise<void>;
  exportUserData(userId: string): Promise<Record<string, unknown>>;

  // Duel stats
  getOrCreateUserGameStats(userId: string): Promise<UserGameStats>;
  updateUserGameStats(userId: string, patch: Partial<UserGameStats>): Promise<UserGameStats>;
  persistDuelSettlement(input: {
    duelId: string;
    a: { userId: string; participant: Partial<DuelParticipant>; stats: Partial<UserGameStats> };
    b: { userId: string; participant: Partial<DuelParticipant>; stats: Partial<UserGameStats> };
    categoryStats?: CategoryStatDelta[];
  }): Promise<void>;
  // Trivia badges (category stats)
  upsertUserCategoryStats(deltas: CategoryStatDelta[], now?: Date): Promise<void>;
  getUserCategoryStats(userId: string): Promise<UserCategoryStats[]>;
  getCategoryStatsForUsers(userIds: string[]): Promise<Array<UserCategoryStats & { isRegistered: boolean }>>;
  getDuelAnswerInterestRows(duelId: string): Promise<{ userId: string; interest: string; isCorrect: boolean }[]>;
  // Duels
  createDuel(duel: InsertDuel): Promise<Duel>;
  createDuelWithParticipants(input: {
    duel: InsertDuel;
    participants: { userId: string; ratingBefore: number }[];
  }): Promise<Duel>;
  getDuel(id: string): Promise<Duel | undefined>;
  updateDuel(id: string, patch: Partial<Duel>): Promise<Duel>;
  claimDuelCompletion(duelId: string, winnerId: string | null): Promise<Duel | undefined>;
  expireDuelIfActive(duelId: string, winnerId?: string | null, categoryStats?: CategoryStatDelta[]): Promise<Duel | undefined>;
  listDuelsForUser(userId: string): Promise<Duel[]>;
  countOpenDuelsBetween(challengerId: string, opponentId: string): Promise<number>;
  addDuelParticipant(p: { duelId: string; userId: string; ratingBefore?: number }): Promise<DuelParticipant>;
  getDuelParticipants(duelId: string): Promise<DuelParticipant[]>;
  markParticipantAttested(duelId: string, userId: string): Promise<void>;
  updateDuelParticipant(duelId: string, userId: string, patch: Partial<DuelParticipant>): Promise<DuelParticipant>;
  recordDuelAnswer(answer: { duelId: string; userId: string; questionId: string; selectedAnswer: string; isCorrect: boolean; serverRevealedAt: Date; answeredAt: Date | null; pointsAwarded: number; }, proof?: { first: boolean; verified: boolean }): Promise<DuelAnswer | null>;
  finalizeDuelAnswer(duelId: string, userId: string, questionId: string, patch: { selectedAnswer: string; isCorrect: boolean; answeredAt: Date; pointsAwarded: number }, verified: boolean): Promise<DuelAnswer | undefined>;
  getDuelAnswers(duelId: string, userId: string): Promise<DuelAnswer[]>;
  getExpiredActiveDuels(now: Date): Promise<Duel[]>;
  pickDuelQuestionIds(categories: string[], count: number, excludeForUserId?: string, opts?: { strictCategory?: boolean; opponentId?: string | null }): Promise<string[]>;
  findDuelOpponentCandidates(excludeUserId: string, minRating: number, maxRating: number, limit: number): Promise<{ userId: string; lastActive: Date | null }[]>;

  // App Attest (iOS) methods
  createAppAttestKey(input: { userId: string; keyId: string; publicKey: string; signCount: number }): Promise<void>;
  getAppAttestKey(keyId: string): Promise<{ id: string; userId: string; keyId: string; publicKey: string; signCount: number } | undefined>;
  advanceAppAttestSignCount(keyId: string, newCount: number): Promise<boolean>;
  createAppAttestChallenge(input: { challenge: string; userId: string; expiresAt: Date }): Promise<void>;
  consumeAppAttestChallenge(challenge: string, userId: string): Promise<boolean>;

  // Friendships
  getFriendshipBetween(a: string, b: string): Promise<Friendship | undefined>;
  getDirectedFriendship(requesterId: string, addresseeId: string): Promise<Friendship | undefined>;
  createFriendRequest(requesterId: string, addresseeId: string): Promise<Friendship | undefined>;
  acceptFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined>;
  declineFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined>;
  endFriendship(userId: string, friendId: string): Promise<boolean>;
  withdrawFriendRequest(requesterId: string, addresseeId: string): Promise<boolean>;
  listFriends(userId: string): Promise<User[]>;
  listIncomingRequestsPending(userId: string): Promise<User[]>;
  getFriendState(userId: string, otherId: string): Promise<FriendState>;
  countFriends(userId: string): Promise<number>;
}

// Every users column except the hashed sign-up IP, for queries that hand whole
// user rows to a client (admin report and post lists, comment authors). The
// hash is used server-side only and must never leave in a payload.
const userColumnsWithoutNetwork = (() => {
  const columns: Partial<ReturnType<typeof getTableColumns<typeof users>>> = { ...getTableColumns(users) };
  delete columns.signupIpHash;
  return columns as Omit<ReturnType<typeof getTableColumns<typeof users>>, "signupIpHash">;
})();

export class PostUnavailableError extends Error {}

/** Rows that stop their requester from asking the addressee (again): the
 *  addressee declined, or removed them from their friends. */
const FRIEND_REQUEST_LOCKS = ["declined", "removed"];

export interface FriendState {
  status: 'none' | 'pending_out' | 'pending_in' | 'friends';
  /** With status 'none': may this person send a request? Whoever declined or
   *  removed the other last is the only one who can. */
  canRequest: boolean;
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Both rows of a pair, always in the same order, so that two answers at the
 *  same moment wait for each other instead of deadlocking. */
async function lockFriendRows(tx: Transaction, a: string, b: string) {
  await tx.select({ id: friendships.id }).from(friendships).where(or(
    and(eq(friendships.requesterId, a), eq(friendships.addresseeId, b)),
    and(eq(friendships.requesterId, b), eq(friendships.addresseeId, a)),
  )).orderBy(friendships.id).for("update");
}

async function applyIgnore(tx: Transaction, userId: string, targetId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(84721, hashtext(${userId + ":" + targetId}))`);
  const [existing] = await tx.select({ id: ignoredUsers.id }).from(ignoredUsers)
    .where(and(eq(ignoredUsers.userId, userId), eq(ignoredUsers.ignoredUserId, targetId))).limit(1);
  if (!existing) await tx.insert(ignoredUsers).values({ userId, ignoredUserId: targetId });
  // A lock on asking stays: otherwise ignoring someone and taking it back would
  // be a way around their "no". Between friends nothing stays: a lock from
  // before they were friends is over.
  const between = or(
    and(eq(friendships.requesterId, userId), eq(friendships.addresseeId, targetId)),
    and(eq(friendships.requesterId, targetId), eq(friendships.addresseeId, userId)),
  );
  const [friends] = await tx.select({ id: friendships.id }).from(friendships)
    .where(and(between, eq(friendships.status, "accepted"))).limit(1);
  await tx.delete(friendships).where(friends ? between : and(between, notInArray(friendships.status, FRIEND_REQUEST_LOCKS)));
}

// Preserve the initial description and recent updates, bounding free-form input.
// Identical retries cannot multiply the same note or reason.
function mergeReportDetails(open: UserReport | PostReport, reasons: string[], note?: string | null) {
  const combined = [...new Set([...open.reasons, ...reasons])];
  const notes = open.customReason?.split("\n\n") ?? [];
  if (note && !notes.includes(note)) notes.push(note);
  return {
    reasons: combined.length > 40 ? [...combined.slice(0, 10), ...combined.slice(-30)] : combined,
    customReason: (notes.length > 8 ? [notes[0], ...notes.slice(-7)] : notes).join("\n\n") || null,
  };
}

// A private, account-specific cache key. No coordinates go in URLs or query keys.
export function locationVersion(user: Pick<User, "id" | "country" | "city" | "latitude" | "longitude">) {
  return createHash("sha256").update(JSON.stringify([
    user.id, user.country, user.city, user.latitude, user.longitude,
  ])).digest("hex");
}

// The DB holds only a server-side key. The browser receives a different
// authenticator for each session. Staff have a separate token namespace.
export function sessionCsrf(key: string, session?: string) {
  return createHmac("sha256", key).update(session === undefined ? "admin" : "user:" + session).digest("hex");
}

export class DatabaseStorage implements IStorage {
  constructor(private readonly recent = process.env.NODE_ENV === "production" &&
    process.env.DISCOVERY_WINDOW_ENABLED !== "false" ? new RecentDiscovery() : undefined) {}

  private async loadRecent(): Promise<RecentRow[]> {
    const cutoff = new Date(Date.now() - 3600000).toISOString();
    const result = await db.execute<RecentRow>(sql`
      SELECT u.*, ARRAY_TO_JSON(ARRAY(
        SELECT DISTINCT i.interest FROM ${userInterests} i WHERE i.user_id = u.id
      )) AS interests
      FROM (
        SELECT id, latitude, longitude, country, city, is_registered, last_active,
               EXTRACT(EPOCH FROM last_active)::float8 * 1000 AS active_ms,
               EXTRACT(EPOCH FROM created_at)::float8 * 1000 AS created_ms
        FROM ${users}
        WHERE ghost_mode = false AND last_active > ${cutoff}::timestamp
        ORDER BY last_active DESC, id LIMIT ${WINDOW_SIZE}
      ) u ORDER BY u.last_active DESC, u.id
    `);
    return result.rows;
  }

  // User methods
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user || undefined;
  }

  // Prepare the query shape once. Each execution still checks both the
  // supplied token and the current expiry whenever the session cache misses.
  private readonly sessionLookup = db
    .select({ user: users, expiresAt: anonymousSessions.expiresAt })
    .from(anonymousSessions)
    .innerJoin(users, eq(anonymousSessions.userId, users.id))
    .where(and(
      eq(anonymousSessions.sessionToken, sql.placeholder('token')),
      gt(anonymousSessions.expiresAt, sql.placeholder('now'))
    )).prepare('session_lookup');

  // Loads the session's user AND normalizes it: a lapsed Pro is reset to free on
  // load (a deliberate write in this read-path; the auth middleware already writes
  // lastActive every request, so this is consistent and only fires on expiry).
  async getUserBySessionToken(token: string): Promise<User | undefined> {
    // A few seconds of cache (server/sessionCache.ts). A cached Pro/ghost row
    // that has since lapsed is not served: it goes through the reset below.
    const cached = sessionCache.get(token);
    if (cached && !(!hasProAccess(cached) && (cached.tier === "pro" || cached.ghostMode))) {
      return cached;
    }
    const loadStartedAt = sessionCache.beginLoad();
    const [session] = await this.sessionLookup.execute({ token, now: new Date().toISOString() });
    const user = session?.user;
    if (!user) return undefined;
    const sessionExpiresAt = session.expiresAt ? session.expiresAt.getTime() : 0;
    // Lazy reset on session load: once a user has no Pro access (real Pro lapsed
    // AND the free-Pro window is closed), drop any Pro tier and any leftover ghost
    // (a free user may have enabled ghost during the free-Pro window).
    if (!hasProAccess(user) && (user.tier === "pro" || user.ghostMode)) {
      const [reset] = await db.update(users)
        .set({ tier: "free", proExpiresAt: null, ghostMode: false })
        .where(eq(users.id, user.id))
        .returning();
      this.recent?.invalidate();
      if (reset) sessionCache.set(token, reset, sessionExpiresAt, loadStartedAt);
      return reset ?? user;
    }
    sessionCache.set(token, user, sessionExpiresAt, loadStartedAt);
    return user;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values({
        ...insertUser,
        latitude: roundCoordinate(insertUser.latitude),
        longitude: roundCoordinate(insertUser.longitude),
        id: randomUUID(),
        createdAt: new Date(),
        lastActive: new Date(),
        isRegistered: false
      })
      .returning();
    return user;
  }

  async updateUser(id: string, updates: Partial<InsertUser>): Promise<User | undefined> {
    const roundedUpdates = {
      ...updates,
      ...(updates.latitude !== undefined && { latitude: roundCoordinate(updates.latitude) }),
      ...(updates.longitude !== undefined && { longitude: roundCoordinate(updates.longitude) })
    };

    const [user] = await db
      .update(users)
      .set(roundedUpdates)
      .where(eq(users.id, id))
      .returning();
    if (['city', 'country', 'district', 'latitude', 'longitude', 'ghostMode', 'isRegistered'].some(key => key in updates)) {
      this.recent?.invalidate();
    }
    sessionCache.invalidateUser(id);
    return user || undefined;
  }

  // Phase-1 admin stand-in for billing: SETS expiry to now+days (does not extend
  // remaining time). The Beans economy (later phase) will own stacking/extension.
  async grantPro(userId: string, days: number): Promise<User | undefined> {
    const proExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const [user] = await db.update(users)
      .set({ tier: "pro", proExpiresAt })
      .where(eq(users.id, userId))
      .returning();
    sessionCache.invalidateUser(userId);
    return user || undefined;
  }

  async revokePro(userId: string): Promise<User | undefined> {
    const [user] = await db.update(users)
      .set({ tier: "free", proExpiresAt: null, ghostMode: false })
      .where(eq(users.id, userId))
      .returning();
    this.recent?.invalidate();
    sessionCache.invalidateUser(userId);
    return user || undefined;
  }

  async redeemPro(userId: string, plan: 'day'|'month'|'year', idempotencyKey: string): Promise<User | undefined> {
    const cost = PRO_PLAN_COST_CB[plan];
    const days = PRO_PLAN_DAYS[plan];
    const result = await db.transaction(async (tx) => {
      // Idempotency check BEFORE balance validation: if the spend row already exists,
      // return the current user state without re-charging (applyBeanDelta checks balance
      // before duplicate detection, so a replay on a zero balance would throw).
      const [existing] = await tx.select({ id: beanTransactions.id })
        .from(beanTransactions)
        .where(and(
          eq(beanTransactions.userId, userId),
          eq(beanTransactions.refType, "pro"),
          eq(beanTransactions.refId, idempotencyKey),
          eq(beanTransactions.reason, "spend_pro"),
        ));
      if (existing) {
        const [u] = await tx.select().from(users).where(eq(users.id, userId));
        return u || undefined;
      }
      const res = await applyBeanDelta(tx, { userId, amount: -cost, reason: "spend_pro", refType: "pro", refId: idempotencyKey });
      if (!res.applied) {
        const [u] = await tx.select().from(users).where(eq(users.id, userId));
        return u || undefined;
      }
      const [u] = await tx.select().from(users).where(eq(users.id, userId));
      const base = u?.proExpiresAt && u.proExpiresAt.getTime() > Date.now() ? u.proExpiresAt.getTime() : Date.now();
      const proExpiresAt = new Date(base + days * 24 * 60 * 60 * 1000);
      const [updated] = await tx.update(users).set({ tier: "pro", proExpiresAt }).where(eq(users.id, userId)).returning();
      return updated || undefined;
    });
    sessionCache.invalidateUser(userId); // after commit
    return result;
  }

  async setGhostMode(userId: string, enabled: boolean): Promise<User | undefined> {
    const [user] = await db.update(users)
      .set({ ghostMode: enabled })
      .where(eq(users.id, userId))
      .returning();
    this.recent?.invalidate();
    sessionCache.invalidateUser(userId);
    return user || undefined;
  }

  async getAllUsersWithoutAvatars(): Promise<User[]> {
    return await db
      .select()
      .from(users)
      .where(isNull(users.avatarUrl));
  }

  // Rank compact rows, then fetch profiles only for the requested page. A full
  // user x interests join used to decode thousands of repeated timestamp/PII
  // fields per request, twice for viewers with both a city and a GPS fix.
  async getDiscoveryCandidates(viewer: User, radiusKm: number): Promise<DiscoveryCandidate[]> {
    const { latitude: lat, longitude: lng } = viewer;
    const recent = this.recent && !(viewer.district && !(viewer.country && viewer.city))
      ? windowCandidates(await this.recent.get(() => this.loadRecent()), viewer, radiusKm)
      : null;
    const rows = recent ?? await this.queryCandidates(viewer, radiusKm);
    const candidates: DiscoveryCandidate[] = [];
    for (const row of rows) {
      let distance: number | null = null;
      if (row.gps && lat != null && lng != null && row.latitude != null && row.longitude != null) {
        const km = this.calculateDistance(snapCoord(lat), snapCoord(lng),
          snapCoord(row.latitude), snapCoord(row.longitude));
        if (km <= radiusKm) distance = km;
        else if (!row.local) continue;
      }
      candidates.push({ id: row.id, isRegistered: !!row.is_registered, interests: row.interests, isNewcomer: isNewcomer(row.created_ms), distance });
    }
    return candidates;
  }

  private async queryCandidates(viewer: User, radiusKm: number) {
    const { latitude: lat, longitude: lng, country, city, district } = viewer;
    const cutoff = new Date(Date.now() - 3600000).toISOString();
    const sources: SQL[] = [];
    const add = (condition: SQL, gps: boolean, capped = true) => {
      sources.push(sql`(
        SELECT id, latitude, longitude, is_registered, created_at, ${gps}::boolean AS gps
        FROM ${users}
        WHERE ghost_mode = false AND last_active > ${cutoff}::timestamp AND (${condition})
        ORDER BY last_active DESC, id
        ${capped ? sql`LIMIT ${DISCOVERY_CANDIDATE_CAP}` : sql``}
      )`);
    };
    if (country && city) {
      add(sql`country = ${country} AND city = ${city}`, false);
    } else if (district) {
      // Legacy district discovery was never capped.
      add(sql`district = ${district}`, false, false);
    }
    if (lat != null && lng != null) {
      const box = discoveryBoundingBox(lat, lng, radiusKm);
      add(sql`latitude IS NOT NULL AND longitude IS NOT NULL
        ${box ? sql`AND latitude BETWEEN ${box.minLat} AND ${box.maxLat}` : sql``}
        ${box && box.minLng !== null ? sql`AND longitude BETWEEN ${box.minLng} AND ${box.maxLng}` : sql``}`, true);
    } else if (!sources.length) {
      add(sql`latitude IS NULL AND longitude IS NULL AND city IS NULL AND country IS NULL`, false);
    }

    // Preserve independent city/GPS caps. One indexed interest lookup per
    // unique candidate; JSON avoids the driver's text-array parser.
    const result = await db.execute<CandidateRow & { gps: boolean; local: boolean }>(sql`
      WITH candidates AS (${sql.join(sources, sql` UNION ALL `)}),
      unique_users AS (
        SELECT id, latitude, longitude, is_registered,
               EXTRACT(EPOCH FROM created_at)::float8 * 1000 AS created_ms,
               bool_or(gps) AS gps, bool_or(NOT gps) AS local
        FROM candidates GROUP BY id, latitude, longitude, is_registered, created_at
      )
      SELECT c.*, ARRAY_TO_JSON(ARRAY(
        SELECT DISTINCT i.interest FROM ${userInterests} i WHERE i.user_id = c.id
      )) AS interests
      FROM unique_users c
    `);
    return result.rows;
  }

  // Only return live profiles. Changes to ghost mode and deletion must
  // take effect even for a request ranking an earlier set of candidates.
  private readonly discoveryProfiles = db.select(profileColumns).from(users)
    .where(and(eq(users.ghostMode, false), sql`${users.id} = ANY(${sql.placeholder('ids')}::uuid[])`))
    .prepare('discovery_profiles');

  async getDiscoveryProfiles(ids: string[]): Promise<ProfileSummary[]> {
    if (!ids.length) return [];
    return this.discoveryProfiles.execute({ ids });
  }

  private readonly discoveryBots = db.select({
    type: botUsers.botType,
    bot: users,
    interests: sql<string[]>`ARRAY_TO_JSON(ARRAY(
      SELECT DISTINCT i.interest FROM ${userInterests} i WHERE i.user_id = ${users.id}
    ))`,
  }).from(botUsers).innerJoin(users, eq(users.id, botUsers.userId))
    .where(and(eq(botUsers.isActive, true), inArray(botUsers.botType, ['triviabot', 'supportbot'])))
    .prepare('discovery_bots');

  async getDiscoveryBots() {
    return this.discoveryBots.execute();
  }

  async getMatchCandidates(userId: string, lat: number, lng: number, radiusKm: number): Promise<UserWithInterests[]> {
    // Get users who have ignored me to exclude them
    const usersIgnoringMe = await this.getUsersIgnoringMe(userId);
    
    // Build the where conditions
    const conditions = [
      // Exclude ghost mode users from discovery
      eq(users.ghostMode, false),
      // Exclude self
      ne(users.id, userId),
      // Only users with location
      sql`${users.latitude} IS NOT NULL AND ${users.longitude} IS NOT NULL`,
      // Within radius (50km default)
      sql`ST_DWithin(
        ST_Point(${users.longitude}, ${users.latitude})::geography,
        ST_Point(${lng}, ${lat})::geography,
        ${radiusKm * 1000}
      )`
    ];
    
    // Exclude users who have ignored me
    if (usersIgnoringMe.length > 0) {
      conditions.push(notInArray(users.id, usersIgnoringMe));
    }
    
    // Query users within radius with their interests in a single optimized query
    const candidatesWithInterests = await db
      .select({
        user: users,
        interest: userInterests.interest
      })
      .from(users)
      .leftJoin(userInterests, eq(users.id, userInterests.userId))
      .where(and(...conditions));

    // Group results by user
    const userMap = new Map<string, UserWithInterests>();
    
    for (const row of candidatesWithInterests) {
      const user = row.user;
      const interest = row.interest;
      
      if (!userMap.has(user.id)) {
        // Calculate distance
        const distance = this.calculateDistance(snapCoord(lat), snapCoord(lng), snapCoord(user.latitude!), snapCoord(user.longitude!));
        
        userMap.set(user.id, {
          ...user,
          interests: [],
          distance: distance, // Distance in km
          matchPercentage: 0 // Will be calculated by matchService
        });
      }
      
      // Add interest if it exists
      if (interest) {
        userMap.get(user.id)!.interests!.push(interest);
      }
    }
    
    return Array.from(userMap.values());
  }

  // `knownLastActive` is the value the caller already holds (req.user from the
  // session lookup). When it is under a minute old the write is skipped
  // entirely; otherwise the UPDATE itself also skips a row refreshed in the
  // last minute, so concurrent requests do not all rewrite it. See lastActive.ts.
  async updateUserLastActive(id: string, knownLastActive?: Date | string | null): Promise<void> {
    if (knownLastActive !== undefined && !shouldRefreshLastActive(knownLastActive)) return;
    await db
      .update(users)
      .set({ lastActive: new Date() })
      .where(and(
        eq(users.id, id),
        sql`(${users.lastActive} IS NULL OR ${users.lastActive} < now() - interval '60 seconds' OR ${users.lastActive} > now())`,
      ));
    sessionCache.invalidateUser(id);
  }

  // Interest methods
  private readonly interestsLookup = db.select({ interest: userInterests.interest })
    .from(userInterests).where(eq(userInterests.userId, sql.placeholder('userId')))
    .prepare('user_interests');

  async getUserInterests(userId: string): Promise<string[]> {
    const interests = await this.interestsLookup.execute({ userId });
    return Array.from(new Set(interests.map(i => i.interest)));
  }

  async setUserInterests(userId: string, interests: string[]): Promise<void> {
    if (process.env.NODE_ENV === 'development') {
      console.log('[STORAGE] setUserInterests called with:', { userId, interests, count: interests.length });
    }

    if (interests.length === 0) {
      if (process.env.NODE_ENV === 'development') {
        console.log('[STORAGE] setUserInterests - No interests to save, returning early');
      }
      return; // No interests to set for new user
    }

    // Remove duplicates before inserting
    const uniqueInterests = Array.from(new Set(interests));
    if (process.env.NODE_ENV === 'development') {
      console.log('[STORAGE] setUserInterests - After deduplication:', uniqueInterests);
    }

    // One round trip per signup, still ignoring duplicate inserts.
    await db.insert(userInterests).values(uniqueInterests.map(interest => ({
      id: randomUUID(), userId, interest,
    }))).onConflictDoNothing();

    if (process.env.NODE_ENV === 'development') {
      console.log('[STORAGE] setUserInterests - Successfully processed', uniqueInterests.length, 'interests');
    }
  }

  async updateUserInterests(userId: string, interests: string[]): Promise<void> {
    if (interests.length === 0) {
      // Only delete if there are existing interests to delete
      await db.delete(userInterests).where(eq(userInterests.userId, userId));
      this.recent?.invalidate();
      return;
    }
    
    // Remove duplicates before updating
    const uniqueInterests = Array.from(new Set(interests));
    
    // Use a transaction to make it atomic and faster for updates
    await db.transaction(async (tx) => {
      // Delete existing interests
      await tx.delete(userInterests).where(eq(userInterests.userId, userId));
      
      // Insert new interests
      await tx.insert(userInterests).values(
        uniqueInterests.map(interest => ({
          id: randomUUID(),
          userId,
          interest
        }))
      );
    });
    this.recent?.invalidate();
  }

  // Anonymous session methods
  // The account and its signup safety checks already exist. Complete the
  // profile and issue credentials in a single commit, using one pool slot.
  async finishAnonymousSignup(userId: string, avatarUrl: string, interests: string[], token: string, expiresAt: Date) {
    const result = await db.execute(sql`
      WITH profile AS (
        UPDATE users SET avatar_url = ${avatarUrl} WHERE id = ${userId}
        RETURNING id
      ), saved_interests AS (
        INSERT INTO user_interests (id, user_id, interest)
        SELECT gen_random_uuid(), profile.id, item
        FROM profile CROSS JOIN jsonb_array_elements_text(${JSON.stringify([...new Set(interests)])}::jsonb) AS items(item)
        ON CONFLICT DO NOTHING
      )
      INSERT INTO anonymous_sessions (id, user_id, session_token, expires_at, created_at)
      SELECT gen_random_uuid(), profile.id, ${token}, ${expiresAt.toISOString()}::timestamp, now() AT TIME ZONE 'UTC'
      FROM profile RETURNING id
    `);
    if (!result.rows.length) throw new Error('Signup account no longer exists');
    sessionCache.invalidateUser(userId);
  }

  async createAnonymousSession(sessionData: InsertAnonymousSession): Promise<AnonymousSession> {
    const [session] = await db
      .insert(anonymousSessions)
      .values({
        ...sessionData,
        id: randomUUID(),
        createdAt: new Date()
      })
      .returning();
    return session;
  }

  async getAnonymousSession(token: string): Promise<AnonymousSession | undefined> {
    const [session] = await db
      .select()
      .from(anonymousSessions)
      .where(and(
        eq(anonymousSessions.sessionToken, token),
        gt(anonymousSessions.expiresAt, new Date())
      ));
    return session || undefined;
  }

  async deleteAnonymousSession(token: string): Promise<void> {
    await db.delete(anonymousSessions).where(eq(anonymousSessions.sessionToken, token));
    sessionCache.invalidateToken(token);
  }

  async deleteExpiredAnonymousSessions(): Promise<void> {
    await db.delete(anonymousSessions).where(lt(anonymousSessions.expiresAt, new Date()));
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await db.delete(anonymousSessions).where(eq(anonymousSessions.userId, userId));
    sessionCache.invalidateUser(userId);
  }

  // Post methods
  // Read and stamp the same row under a lock. An intervening profile edit
  // cannot move this post between the comparison and the insert.
  async publishPost(userId: string, content: string, expected: unknown) {
    return db.transaction(async tx => {
      const [current] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
      if (!current || (expected !== undefined && expected !== locationVersion(current))) return null;
      const { country, city, latitude, longitude } = current;
      const [post] = await tx.insert(posts).values({
        id: randomUUID(), userId, content, country, city, latitude, longitude, createdAt: new Date(),
      }).returning();
      return post;
    });
  }

  async createPost(postData: InsertPost): Promise<Post> {
    const [post] = await db
      .insert(posts)
      .values({
        ...postData,
        id: randomUUID(),
        createdAt: new Date()
      })
      .returning();
    return post;
  }

  async getPostById(postId: string): Promise<Post | null> {
    const [post] = await db
      .select()
      .from(posts)
      .where(eq(posts.id, postId))
      .limit(1);
    return post || null;
  }

  // Keep the location modes distinct so a city-only feed still
  // works without PostGIS. Build the projection once per shape instead of
  // rebuilding its large set of author fields on every poll.
  private readonly cityFilter = and(eq(posts.country, sql.placeholder("country")), eq(posts.city, sql.placeholder("city")));
  private readonly gpsFilter = sql`${posts.latitude} IS NOT NULL AND ${posts.longitude} IS NOT NULL AND
    ST_DWithin(ST_Point(${posts.longitude}, ${posts.latitude})::geography,
               ST_Point(${sql.placeholder("lng")}, ${sql.placeholder("lat")})::geography,
               ${sql.placeholder("meters")})`;
  private readonly feeds = {
    all: this.feedPage().prepare("feed_all"),
    city: this.feedPage(this.cityFilter).prepare("feed_city"),
    recentGps: this.feedPage(this.gpsFilter, true).prepare("feed_recent_gps"),
    gps: this.feedPage(this.gpsFilter).prepare("feed_gps"),
    global: this.feedPage(and(isNull(posts.latitude), isNull(posts.longitude),
      isNull(posts.city), isNull(posts.country))).prepare("feed_global"),
  };

  async getLocalPosts(lat?: number, lng?: number, radiusKm: number = 50, limit = 100, country?: string, city?: string): Promise<FeedPost[]> {
    const byCity = country && city;
    const params = { limit, city, country, lat, lng, meters: radiusKm * 1000 };
    if (byCity) return this.feeds.city.execute(params);
    if (lat !== undefined && lng !== undefined) {
      try {
        // In dense cities a spatial index can return thousands of hits to sort.
        // Try the newest posts in feed order first. A full page is exact because
        // every post outside this window sorts after it. A short page proves
        // nothing about older matches, so repeat the original unrestricted query.
        const recent = await this.feeds.recentGps
          .execute({ ...params, windowSize: Math.min(800, limit * 8) });
        if (recent.length === limit) return recent;
        return await this.feeds.gps.execute(params);
      } catch (error) {
        // Do not retry pool or statement timeouts with a fallback query.
        const cause = (error as { cause?: { code?: string } }).cause ?? error;
        if (!['42883', '42704'].includes((cause as { code?: string }).code ?? '')) throw error;
        console.error('PostGIS unavailable, falling back to the non-GPS feed');
      }
    }
    return this.feeds.all.execute(params);
  }

  async getGlobalPosts(limit = 100, onlyPostsWithoutLocation = false): Promise<FeedPost[]> {
    return (onlyPostsWithoutLocation ? this.feeds.global : this.feeds.all).execute({ limit });
  }

  private feedPage(condition?: SQL, newestFirst = false) {
    // Keep the same alias for both sources so they share the exact city and
    // PostGIS predicates, including the original radius and null handling.
    const source = newestFirst
      ? db.select().from(posts).orderBy(desc(posts.createdAt), desc(posts.id))
          .limit(sql.placeholder("windowSize")).as("posts")
      : posts;
    const page = db.select().from(source).where(condition)
      .orderBy(desc(posts.createdAt), desc(posts.id)).limit(sql.placeholder("limit")).as("page");
    return db
      .select({
        id: page.id,
        content: page.content,
        userId: page.userId,
        createdAt: page.createdAt,
        commentCount: page.commentCount,
        likeCount: page.likeCount,
        author: profileColumns,
      })
      .from(page)
      .innerJoin(users, eq(page.userId, users.id))
      .orderBy(desc(page.createdAt), desc(page.id));
  }

  // Message methods
  // A chat is ordered by time and then by a random id, so two messages saved in
  // the same millisecond (TriviaBot sends pairs) could change places when the
  // chat was loaded again. Give each its own millisecond.
  private lastMessageAt = 0;
  private nextMessageTime(): Date {
    const now = Date.now();
    const behind = this.lastMessageAt - now;
    this.lastMessageAt = behind >= 0 && behind < 1000 ? this.lastMessageAt + 1 : now;
    return new Date(this.lastMessageAt);
  }

  async createMessage(messageData: InsertMessage): Promise<Message> {
    const [message] = await db
      .insert(messages)
      .values({
        ...messageData,
        id: randomUUID(),
        createdAt: this.nextMessageTime(),
        isRead: false
      })
      .returning();
    return message;
  }

  async getConversation(userId1: string, userId2: string): Promise<Message[]> {
    // The latest CONVERSATION_HISTORY_LIMIT messages, returned oldest first.
    // Both clients load a conversation in one request (no paging), so a cap
    // keeps a very long chat from turning every open into a huge read.
    const latest = await db
      .select()
      .from(messages)
      .where(
        sql`(${messages.senderId} = ${userId1} AND ${messages.receiverId} = ${userId2}) OR 
            (${messages.senderId} = ${userId2} AND ${messages.receiverId} = ${userId1})`
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(CONVERSATION_HISTORY_LIMIT);
    return latest.reverse();
  }

  async hasConversation(userId1: string, userId2: string): Promise<boolean> {
    const [row] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        sql`(${messages.senderId} = ${userId1} AND ${messages.receiverId} = ${userId2}) OR 
            (${messages.senderId} = ${userId2} AND ${messages.receiverId} = ${userId1})`
      )
      .limit(1);
    return !!row;
  }

  // A new account often has a welcome message before its first poll.
  // Read the inbox in one snapshot and one pool checkout. Rank only message
  // keys, then fetch content for the latest rows without loading voice data.
  private readonly inboxViewer = sql.placeholder('viewer');
  // Preserve the existing UTC epoch rounding for database-generated
  // timestamps with microseconds, including the ordering of ties.
  private readonly inboxTime = sql<Date | null>`(EXTRACT(EPOCH FROM ${messages.createdAt}) * 1000)::bigint`
    .mapWith(ms => new Date(Number(ms)));
  private readonly inbox = db.select({
    otherUser: users,
    lastMessage: {
      id: messages.id, senderId: messages.senderId, receiverId: messages.receiverId,
      content: messages.content, messageType: messages.messageType,
      audioData: sql<null>`NULL`, audioDuration: messages.audioDuration,
      replyToId: messages.replyToId,
      isRead: messages.isRead, createdAt: this.inboxTime,
    },
    unreadCount: sql<number>`latest.unread_count`,
    isFavorite: sql<boolean>`EXISTS (
      SELECT 1 FROM ${userFavorites} f
      WHERE f.user_id = ${this.inboxViewer} AND f.favorite_user_id = latest.partner
    )`,
  }).from(sql`(
    SELECT DISTINCT ON (partner) partner, id,
           (count(*) FILTER (WHERE unread) OVER (PARTITION BY partner))::int AS unread_count
    FROM (
      SELECT receiver_id AS partner, id, created_at, false AS unread
      FROM ${messages} WHERE sender_id = ${this.inboxViewer}
      UNION ALL
      SELECT sender_id AS partner, id, created_at, is_read = false AS unread
      FROM ${messages} WHERE receiver_id = ${this.inboxViewer}
    ) history
    ORDER BY partner, created_at DESC, id DESC
  ) latest`)
    .innerJoin(messages, sql`${messages.id} = latest.id`)
    .innerJoin(users, sql`${users.id} = latest.partner`)
    // Ignoring hides the chat for both people; its messages stay, so it is
    // back when the ignore is lifted (founder, 2027-01-02).
    .where(sql`NOT EXISTS (
      SELECT 1 FROM ${ignoredUsers} i
      WHERE i.user_id = latest.partner AND i.ignored_user_id = ${this.inboxViewer}
    ) AND NOT EXISTS (
      SELECT 1 FROM ${ignoredUsers} i
      WHERE i.user_id = ${this.inboxViewer} AND i.ignored_user_id = latest.partner
    )`)
    .orderBy(desc(this.inboxTime), users.id)
    .prepare('conversation_inbox');

  async getConversations(userId: string): Promise<Conversation[]> {
    return this.inbox.execute({ viewer: userId });
  }

  async markMessagesAsRead(senderId: string, receiverId: string): Promise<number> {
    const rows = await db
      .update(messages)
      .set({ isRead: true })
      .where(
        and(
          eq(messages.senderId, senderId),
          eq(messages.receiverId, receiverId),
          // Only unread rows: without this every open of a conversation
          // rewrote every message in it. (`is_read` is nullable.)
          sql`${messages.isRead} IS NOT TRUE`
        )
      )
      .returning({ id: messages.id });
    return rows.length;
  }

  async markMessageAsRead(messageId: string, receiverId: string): Promise<string | null> {
    const [row] = await db
      .update(messages)
      .set({ isRead: true })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.receiverId, receiverId),
          eq(messages.isRead, false)
        )
      )
      .returning({ senderId: messages.senderId });
    return row?.senderId ?? null;
  }

  // The same rule as the inbox: nothing from a person on either side of an
  // ignore, or the dot would point at a chat that is not in the list.
  private readonly unreadCount = db.select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(messages).where(and(
      eq(messages.receiverId, sql.placeholder('userId')),
      eq(messages.isRead, false),
      sql`NOT EXISTS (SELECT 1 FROM ${ignoredUsers} i
          WHERE i.ignored_user_id = ${messages.receiverId} AND i.user_id = ${messages.senderId})
        AND NOT EXISTS (SELECT 1 FROM ${ignoredUsers} i
          WHERE i.user_id = ${messages.receiverId} AND i.ignored_user_id = ${messages.senderId})`
    )).prepare('unread_count');

  async getUnreadMessageCount(userId: string): Promise<number> {
    const [row] = await this.unreadCount.execute({ userId });
    return row.count;
  }

  // Helper function to calculate distance between two points
  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    return distanceKm(lat1, lon1, lat2, lon2);
  }

  // Ignore methods
  async ignoreUser(userId: string, ignoredUserId: string): Promise<void> {
    await db.transaction(tx => applyIgnore(tx, userId, ignoredUserId));
  }

  async unignoreUser(userId: string, ignoredUserId: string): Promise<void> {
    await db.delete(ignoredUsers).where(
      and(
        eq(ignoredUsers.userId, userId),
        eq(ignoredUsers.ignoredUserId, ignoredUserId)
      )
    );
  }

  private readonly mutualIgnores = db.select({
    userId: ignoredUsers.userId,
    ignoredUserId: ignoredUsers.ignoredUserId,
  }).from(ignoredUsers).where(or(
    eq(ignoredUsers.userId, sql.placeholder('userId')),
    eq(ignoredUsers.ignoredUserId, sql.placeholder('userId'))
  )).prepare('mutual_ignores');

  async getHiddenUserIds(userId: string) {
    const rows = await this.mutualIgnores.execute({ userId });
    return new Set(rows.map(row => row.userId === userId ? row.ignoredUserId : row.userId));
  }

  // Only the owner's outgoing ignores, with enough information to undo one.
  async getIgnoredProfiles(userId: string) {
    return db.select({ id: users.id, username: users.username, avatarUrl: users.avatarUrl })
      .from(ignoredUsers)
      .innerJoin(users, eq(users.id, ignoredUsers.ignoredUserId))
      .where(eq(ignoredUsers.userId, userId))
      .orderBy(users.username);
  }

  async getIgnoredUsers(userId: string): Promise<string[]> {
    const result = await db
      .select({ ignoredUserId: ignoredUsers.ignoredUserId })
      .from(ignoredUsers)
      .where(eq(ignoredUsers.userId, userId));
    
    return result.map(row => row.ignoredUserId);
  }

  async getUsersIgnoringMe(userId: string): Promise<string[]> {
    const result = await db
      .select({ userId: ignoredUsers.userId })
      .from(ignoredUsers)
      .where(eq(ignoredUsers.ignoredUserId, userId));
    
    return result.map(row => row.userId);
  }

  async isUserIgnored(userId: string, targetUserId: string): Promise<boolean> {
    const result = await db
      .select({ id: ignoredUsers.id })
      .from(ignoredUsers)
      .where(
        and(
          eq(ignoredUsers.userId, userId),
          eq(ignoredUsers.ignoredUserId, targetUserId)
        )
      )
      .limit(1);

    return result.length > 0;
  }

  async addToFavorites(userId: string, favoriteUserId: string): Promise<void> {
    // Check if user has reached the limit (50)
    const currentFavorites = await this.getFavoriteUsers(userId);
    if (currentFavorites.length >= 50) {
      throw new Error("You have reached the maximum limit of 50 favorites");
    }

    await db.insert(userFavorites).values({
      userId,
      favoriteUserId
    }).onConflictDoNothing(); // Prevent duplicate favorites
  }

  async removeFromFavorites(userId: string, favoriteUserId: string): Promise<void> {
    await db.delete(userFavorites).where(
      and(
        eq(userFavorites.userId, userId),
        eq(userFavorites.favoriteUserId, favoriteUserId)
      )
    );
  }

  async getFavoriteUsers(userId: string): Promise<string[]> {
    const result = await db
      .select({ favoriteUserId: userFavorites.favoriteUserId })
      .from(userFavorites)
      .where(eq(userFavorites.userId, userId));

    return result.map(row => row.favoriteUserId);
  }

  async isFavorite(userId: string, targetUserId: string): Promise<boolean> {
    const result = await db
      .select({ id: userFavorites.id })
      .from(userFavorites)
      .where(
        and(
          eq(userFavorites.userId, userId),
          eq(userFavorites.favoriteUserId, targetUserId)
        )
      )
      .limit(1);

    return result.length > 0;
  }

  async deleteConversation(currentUserId: string, otherUserId: string): Promise<void> {
    await db.delete(messages)
      .where(
        or(
          and(eq(messages.senderId, currentUserId), eq(messages.receiverId, otherUserId)),
          and(eq(messages.senderId, otherUserId), eq(messages.receiverId, currentUserId))
        )
      );
  }

  // Rating methods
  async submitRating(rating: InsertUserRating): Promise<UserRating | null> {
    try {
      // Check for existing rating by this rater for this user
      const existingRating = await db
        .select()
        .from(userRatings)
        .where(
          and(
            eq(userRatings.raterId, rating.raterId),
            eq(userRatings.ratedUserId, rating.ratedUserId)
          )
        )
        .limit(1);

      let result: UserRating;

      if (existingRating.length > 0) {
        // Update existing rating
        const [updated] = await db
          .update(userRatings)
          .set({
            rating: rating.rating,
            processedAt: new Date()
          })
          .where(eq(userRatings.id, existingRating[0].id))
          .returning();
        result = updated;
      } else {
        // Insert new rating
        const ratingWithProcessing = {
          ...rating,
          processedAt: new Date()
        };

        const [newRating] = await db
          .insert(userRatings)
          .values([ratingWithProcessing as any])
          .returning();
        result = newRating;
      }
      
      await this.updateUserAverageRating(rating.ratedUserId);
      
      return result;
    } catch (error) {
      return null;
    }
  }

  async canUserRate(raterId: string, ratedUserId: string, conversationPartnerId: string): Promise<boolean> {
    // Get all messages in the conversation, ordered by creation time
    const allMessages = await db
      .select()
      .from(messages)
      .where(
        or(
          and(eq(messages.senderId, raterId), eq(messages.receiverId, conversationPartnerId)),
          and(eq(messages.senderId, conversationPartnerId), eq(messages.receiverId, raterId))
        )
      )
      .orderBy(messages.createdAt);
    
    if (allMessages.length === 0) return false;
    
    // Check who sent the first message
    const firstMessage = allMessages[0];
    const firstSender = firstMessage.senderId;
    
    // Check if both users have sent at least one message
    const raterSentMessage = allMessages.some(m => m.senderId === raterId);
    const partnerSentMessage = allMessages.some(m => m.senderId === conversationPartnerId);
    const bothHaveReplied = raterSentMessage && partnerSentMessage;
    
    // Eligibility rules:
    // 1. If first sender is the person being rated, rater can rate them
    // 2. If both have sent messages, both can rate each other
    const canRate = (firstSender === ratedUserId) || bothHaveReplied;
    
    return canRate;
  }

  private async updateUserAverageRating(userId: string): Promise<void> {
    const processedRatings = await db
      .select()
      .from(userRatings)
      .where(
        and(
          eq(userRatings.ratedUserId, userId),
          sql`${userRatings.processedAt} IS NOT NULL`
        )
      );

    if (processedRatings.length === 0) {
      await db
        .update(users)
        .set({ averageRating: 0, ratingCount: 0 })
        .where(eq(users.id, userId));
      sessionCache.invalidateUser(userId);
      return;
    }

    // Calculate average with default 5 rating logic:
    // First rating: (5 + rating) / 2
    // Subsequent ratings: normal average
    let averageRating: number;
    
    if (processedRatings.length === 1) {
      // First rating: calculate as (5 + rating) / 2
      averageRating = (5 + processedRatings[0].rating) / 2;
    } else {
      // Multiple ratings: normal average
      const totalRating = processedRatings.reduce((sum, r) => sum + r.rating, 0);
      averageRating = totalRating / processedRatings.length;
    }
    
    // Store as integer (multiply by 100 for precision, e.g., 4.5 becomes 450)
    const averageRatingInt = Math.round(averageRating * 100);
    
    await db
      .update(users)
      .set({ 
        averageRating: averageRatingInt,
        ratingCount: processedRatings.length 
      })
      .where(eq(users.id, userId));
    sessionCache.invalidateUser(userId);
  }

  async getUserRating(userId: string): Promise<{ rating: number; count: number }> {
    const [user] = await db
      .select({ averageRating: users.averageRating, ratingCount: users.ratingCount })
      .from(users)
      .where(eq(users.id, userId));
    
    if (!user) {
      return { rating: 0, count: 0 };
    }
    
    return {
      rating: user.averageRating ? user.averageRating / 100 : 0,
      count: user.ratingCount || 0
    };
  }

  // Report methods
  async reportUser(reporterId: string, reportedUserId: string): Promise<UserReport> {
    const [report] = await db
      .insert(userReports)
      .values({ 
        id: randomUUID(),
        reporterId, 
        reportedUserId,
        reasons: ['Legacy report'],
        customReason: null,
        reportTimestamp: new Date()
      })
      .returning();
    return report;
  }

  async reportUserDetailed(
    reporterId: string,
    reportedUserId: string,
    reasons: string[],
    customReason?: string | null,
    _timestamp?: string,
    contextType: string = 'profile',
    blockUser = false,
  ): Promise<UserReport> {
    return db.transaction(async tx => {
      // Serialize even the first submission, before there is a row to lock.
      const key = [reporterId, reportedUserId, contextType].join(":");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(84722, hashtext(${key}))`);
      const [open] = await tx.select().from(userReports).where(and(
        eq(userReports.reporterId, reporterId), eq(userReports.reportedUserId, reportedUserId),
        eq(userReports.contextType, contextType), eq(userReports.status, 'pending'),
      )).limit(1).for("update");
      if (blockUser) await applyIgnore(tx, reporterId, reportedUserId);
      const [report] = open
        ? await tx.update(userReports).set(mergeReportDetails(open, reasons, customReason))
          .where(eq(userReports.id, open.id)).returning()
        : await tx.insert(userReports).values({
          reporterId, reportedUserId, reasons, customReason, contextType,
        }).returning();
      return report;
    });
  }

  async captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages: number = 20): Promise<number> {
    return db.transaction(async tx => {
      // Concurrent retries must see the previous capture before checking IDs.
      const [report] = await tx.select({ id: userReports.id }).from(userReports).where(and(
        eq(userReports.id, reportId), eq(userReports.reporterId, reporterId),
        eq(userReports.reportedUserId, reportedUserId),
      )).for("update");
      if (!report) return 0;
      // Limit BEFORE deduplication. A retry must never walk backwards into
      // older private history. Only copy the text or voice placeholder.
      const rows = await tx.execute(sql`
        WITH recent AS (
          SELECT id, sender_id, content, message_type, created_at
          FROM messages
          WHERE (sender_id = ${reporterId} AND receiver_id = ${reportedUserId})
             OR (sender_id = ${reportedUserId} AND receiver_id = ${reporterId})
          ORDER BY created_at DESC, id DESC LIMIT ${maxMessages}
        )
        INSERT INTO report_evidence
          (report_id, message_id, sender_id, content, message_type, message_created_at)
        SELECT ${reportId}, id, sender_id, content, message_type, COALESCE(created_at, now())
          FROM recent m
          WHERE NOT EXISTS (SELECT 1 FROM report_evidence e
            WHERE e.report_id = ${reportId} AND e.message_id = m.id)
          ORDER BY created_at, id
        RETURNING id
      `);
      return rows.rows.length;
    });
  }

  async getReportEvidence(reportId: string): Promise<ReportEvidence[]> {
    return await db.select().from(reportEvidence)
      .where(eq(reportEvidence.reportId, reportId))
      .orderBy(reportEvidence.messageCreatedAt, reportEvidence.messageId);
  }

  async purgeExpiredReportEvidence(olderThanDays: number = 90): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 3600 * 1000);
    const result = await db.execute(sql`
      DELETE FROM report_evidence
      WHERE report_id IN (
        SELECT id FROM user_reports
        WHERE status IN ('dismissed', 'reviewed')
          AND reviewed_at IS NOT NULL AND reviewed_at < ${cutoff}
      )
      OR report_id IN (
        SELECT id FROM post_reports
        WHERE status IN ('dismissed', 'reviewed')
          AND reviewed_at IS NOT NULL AND reviewed_at < ${cutoff}
      )
      OR (
        NOT EXISTS (SELECT 1 FROM post_reports WHERE post_reports.id = report_evidence.report_id)
        AND NOT EXISTS (SELECT 1 FROM user_reports WHERE user_reports.id = report_evidence.report_id)
        AND captured_at < ${cutoff}
      )
    `) as unknown as { rowCount: number | null };
    return result.rowCount ?? 0;
  }

  async getReportedUsers(reporterId: string): Promise<string[]> {
    const reports = await db
      .select({ reportedUserId: userReports.reportedUserId })
      .from(userReports)
      .where(eq(userReports.reporterId, reporterId));
    return reports.map(r => r.reportedUserId);
  }

  // Post reporting methods
  async reportPost(
    reporterId: string,
    postId: string,
    reasons: string[],
    customReason?: string | null
  ): Promise<PostReport> {
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(84723, hashtext(${reporterId + ":" + postId}))`);
      const [open] = await tx.select().from(postReports).where(and(
        eq(postReports.reporterId, reporterId), eq(postReports.postId, postId),
        eq(postReports.status, 'pending'),
      )).limit(1).for("update");
      if (open) {
        const [updated] = await tx.update(postReports).set(mergeReportDetails(open, reasons, customReason))
          .where(eq(postReports.id, open.id)).returning();
        return updated;
      }

      // Read the original on the server. The post and its snapshot cannot
      // disappear between this read and committing the report.
      const [post] = await tx.select({
        userId: posts.userId, content: posts.content, createdAt: posts.createdAt,
      }).from(posts).where(eq(posts.id, postId)).for("share");
      if (!post) throw new PostUnavailableError();
      const [report] = await tx.insert(postReports).values({
        reporterId, postId, reasons, customReason,
      }).returning();
      await tx.insert(reportEvidence).values({
        reportId: report.id, messageId: postId, senderId: post.userId,
        content: post.content, messageType: "post", messageCreatedAt: post.createdAt ?? new Date(),
      });
      return report;
    });
  }

  async getReportedPosts(reporterId: string): Promise<string[]> {
    const reports = await db
      .select({ postId: postReports.postId })
      .from(postReports)
      .where(eq(postReports.reporterId, reporterId));
    return reports.map(r => r.postId);
  }

  // CSRF token methods (PostgreSQL-backed, replaces in-memory storage)
  // ATOMIC: Uses INSERT ... ON CONFLICT DO UPDATE to prevent race conditions
  async generateCsrfToken(userId: string, session?: string): Promise<string> {
    // v2 distinguishes private keys from pre-migration tokens exposed to JS.
    // Reuse an unexpired key atomically even on simultaneous initial page loads.
    const token = "v2:" + randomBytes(30).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const keep = sql`${csrfTokens.token} LIKE 'v2:%' AND ${csrfTokens.expiresAt} > (now() AT TIME ZONE 'UTC')`;
    const [row] = await db.insert(csrfTokens).values({ userId, token, expiresAt })
      .onConflictDoUpdate({
        target: csrfTokens.userId,
        set: {
          token: sql`CASE WHEN ${keep} THEN ${csrfTokens.token} ELSE excluded.token END`,
          expiresAt: sql`CASE WHEN ${keep} THEN ${csrfTokens.expiresAt} ELSE excluded.expires_at END`,
        },
      }).returning({ key: csrfTokens.token });
    return sessionCsrf(row.key, session);
  }

  async validateCsrfToken(userId: string, token: string, session?: string): Promise<boolean> {
    if (!/^[a-f0-9]{64}$/.test(token)) return false;
    const [row] = await db.select().from(csrfTokens).where(and(
      eq(csrfTokens.userId, userId), gt(csrfTokens.expiresAt, new Date())
    ));
    if (!row?.token.startsWith("v2:")) return false;
    return timingSafeEqual(Buffer.from(sessionCsrf(row.token, session)), Buffer.from(token));
  }

  async cleanupExpiredCsrfTokens(): Promise<void> {
    await db.delete(csrfTokens).where(lt(csrfTokens.expiresAt, new Date()));
  }

  // Rate limiting methods (PostgreSQL-backed, replaces in-memory storage)
  // ATOMIC: Uses INSERT ... ON CONFLICT DO UPDATE to prevent race conditions
  async checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
    return (await this.consumeLimit(key, limit, windowMs)) === null;
  }

  // null = allowed. Return the existing window end on refusal, even on repeated attempts.
  async consumeLimit(key: string, limit: number, windowMs: number): Promise<Date | null> {
    const now = new Date();
    const resetAt = new Date(now.getTime() + windowMs);
    
    // Drizzle writes a timestamp column as its UTC wall time, but a raw Date in
    // an sql`` template goes over as local time with an offset, which Postgres
    // drops for a `timestamp` column. On a non-UTC machine that made the second
    // call see the window as expired and start again at 1 (one extra allowed).
    // Compare against the same UTC wall time Drizzle stores.
    const nowUtc = sql`${now.toISOString().replace('Z', '')}::timestamp`;
    const resetAtUtc = sql`${resetAt.toISOString().replace('Z', '')}::timestamp`;

    // Atomic upsert: Increment count or reset if expired, all in one query
    // This prevents race conditions where concurrent requests could bypass the limit
    const [result] = await db
      .insert(rateLimits)
      .values({
        id: randomUUID(),
        key,
        count: 1,
        resetAt,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          // If window expired, reset to 1; otherwise increment
          count: sql`CASE 
            WHEN ${rateLimits.resetAt} < ${nowUtc} THEN 1
            ELSE ${rateLimits.count} + 1
          END`,
          // If window expired, set new resetAt; otherwise keep existing
          resetAt: sql`CASE 
            WHEN ${rateLimits.resetAt} < ${nowUtc} THEN ${resetAtUtc}
            ELSE ${rateLimits.resetAt}
          END`,
          updatedAt: now
        }
      })
      .returning();
    
    // Check limit AFTER atomic update
    return result.count <= limit ? null : result.resetAt;
  }

  async cleanupExpiredRateLimits(): Promise<void> {
    await db.delete(rateLimits).where(lt(rateLimits.resetAt, new Date()));
  }

  // Admin methods
  async getAdminByUserId(userId: string): Promise<Admin | undefined> {
    const [admin] = await db.select().from(admins).where(eq(admins.userId, userId));
    return admin || undefined;
  }

  async createAdmin(insertAdmin: InsertAdmin): Promise<Admin> {
    const [admin] = await db
      .insert(admins)
      .values({
        ...insertAdmin,
        id: randomUUID(),
        createdAt: new Date(),
      })
      .returning();
    return admin;
  }

  async deleteAdmin(userId: string): Promise<void> {
    await db.delete(admins).where(eq(admins.userId, userId));
  }

  async getAllAdmins(): Promise<Admin[]> {
    return await db.select().from(admins).orderBy(desc(admins.createdAt));
  }

  async getAdminByEmail(email: string): Promise<Admin | undefined> {
    const [admin] = await db.select().from(admins).where(eq(admins.email, email));
    return admin || undefined;
  }

  async getAdminById(adminId: string): Promise<Admin | undefined> {
    const [admin] = await db.select().from(admins).where(eq(admins.id, adminId));
    return admin || undefined;
  }

  async updateAdminPassword(adminId: string, passwordHash: string, mustChangePassword: boolean = false): Promise<void> {
    await db
      .update(admins)
      .set({ passwordHash, mustChangePassword })
      .where(eq(admins.id, adminId));
  }

  async incrementAdminFailedLoginAttempts(adminId: string): Promise<void> {
    await db
      .update(admins)
      .set({
        failedLoginAttempts: sql`${admins.failedLoginAttempts} + 1`
      })
      .where(eq(admins.id, adminId));
  }

  async resetAdminFailedLoginAttempts(adminId: string): Promise<void> {
    await db
      .update(admins)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null
      })
      .where(eq(admins.id, adminId));
  }

  async lockAdminAccount(adminId: string, lockDurationMs: number): Promise<void> {
    const lockedUntil = new Date(Date.now() + lockDurationMs);
    await db
      .update(admins)
      .set({ lockedUntil })
      .where(eq(admins.id, adminId));
  }

  async updateAdminLastLogin(adminId: string): Promise<void> {
    await db
      .update(admins)
      .set({ lastLogin: new Date() })
      .where(eq(admins.id, adminId));
  }

  // Admin session methods
  async createAdminSession(insertSession: InsertAdminSession): Promise<AdminSession> {
    const [session] = await db
      .insert(adminSessions)
      .values({
        ...insertSession,
        id: randomUUID(),
        createdAt: new Date(),
      })
      .returning();
    return session;
  }

  async getAdminSession(token: string): Promise<{ admin: Admin; session: AdminSession; lockdown:string | null; temporary:TemporaryTool[] } | undefined> {
    const [result] = await db
      .select({admins,admin_sessions:adminSessions,lockdown:activeIncident,temporary:sessionTools(sql`${admins}`)})
      .from(adminSessions)
      .innerJoin(admins, eq(adminSessions.adminId, admins.id))
      .where(
        and(
          eq(adminSessions.sessionToken, token),
          isNull(admins.suspendedAt),
          withinModeratorDeadlines,
          liveAdminSession
        )
      );

    if (!result) return undefined;

    return {
      admin: result.admins,
      session: result.admin_sessions,
      lockdown: result.lockdown,
      temporary: result.temporary,
    };
  }

  async deleteAdminSession(token: string): Promise<void> {
    await db.delete(adminSessions).where(eq(adminSessions.sessionToken, token));
  }

  async deleteAdminSessionsByAdminId(adminId: string): Promise<void> {
    await db.transaction(async tx => {
      await tx.delete(adminSessions).where(eq(adminSessions.adminId, adminId));
      await tx.execute(sql`UPDATE admin_sign_in_alerts SET browser_hash=NULL WHERE admin_id=${adminId}`);
    });
  }

  async deleteExpiredAdminSessions(): Promise<void> {
    await db.delete(adminSessions).where(sql`NOT ${liveAdminSession}`);
  }

  // Admin password reset token methods
  async createPasswordResetToken(insertToken: InsertAdminPasswordResetToken): Promise<AdminPasswordResetToken> {
    const [token] = await db
      .insert(adminPasswordResetTokens)
      .values({
        ...insertToken,
        id: randomUUID(),
        createdAt: new Date(),
      })
      .returning();
    return token;
  }

  async getPasswordResetToken(token: string): Promise<AdminPasswordResetToken | undefined> {
    const [resetToken] = await db
      .select()
      .from(adminPasswordResetTokens)
      .where(
        and(
          eq(adminPasswordResetTokens.token, token),
          gt(adminPasswordResetTokens.expiresAt, new Date()),
          isNull(adminPasswordResetTokens.usedAt)
        )
      );
    return resetToken || undefined;
  }

  async markPasswordResetTokenAsUsed(tokenId: string): Promise<void> {
    await db
      .update(adminPasswordResetTokens)
      .set({ usedAt: new Date() })
      .where(eq(adminPasswordResetTokens.id, tokenId));
  }

  async deleteExpiredPasswordResetTokens(): Promise<void> {
    await db
      .delete(adminPasswordResetTokens)
      .where(
        or(
          lt(adminPasswordResetTokens.expiresAt, new Date()),
          sql`${adminPasswordResetTokens.usedAt} IS NOT NULL`
        )
      );
  }

  // Ban methods
  async banUser(insertBan: InsertBannedUser): Promise<BannedUser> {
    const [ban] = await db
      .insert(bannedUsers)
      .values({
        ...insertBan,
        id: randomUUID(),
        bannedAt: new Date(),
        isActive: true,
      })
      .returning();
    return ban;
  }

  async banUserWithHistory(insertBan: InsertBannedUser, historyMeta: { reason: string; reportId?: string | null; createdBy: string; directDuration?: number | null }): Promise<BannedUser> {
    return await db.transaction(async (tx) => {
      const [ban] = await tx.insert(bannedUsers)
        .values({ ...insertBan, id: randomUUID(), bannedAt: new Date(), isActive: true })
        .onConflictDoUpdate({
          target:bannedUsers.userId,
          set:{...insertBan,appealPolicy:insertBan.appealPolicy ?? "legacy",expiresAt:insertBan.expiresAt ?? null,
            bannedAt:sql`clock_timestamp() AT TIME ZONE 'UTC'`,isActive:true},
          setWhere:sql`NOT banned_users.is_active OR banned_users.expires_at <= now() AT TIME ZONE 'UTC'`,
        })
        .returning();
      if(!ban) throw new Error("Account already banned");
      await tx.insert(moderationActions).values({
        id: randomUUID(), userId: insertBan.userId, action: "ban",
        reason: historyMeta.reason, source: "admin", reportId: historyMeta.reportId ?? null,
        expiresAt: insertBan.expiresAt ?? null, createdBy: historyMeta.createdBy, createdAt: new Date(),
      });
      if (historyMeta.directDuration === null || historyMeta.directDuration === 168) {
        await recordExecution(tx,insertBan.userId,historyMeta.createdBy,historyMeta.directDuration===null?"ban":"suspend");
      }
      return ban;
    });
  }

  // Non-HTTP maintenance helper. Admin lifting goes through moderationApprovals.
  async unbanUser(userId: string): Promise<void> {
    await db
      .update(bannedUsers)
      .set({ isActive: false })
      .where(eq(bannedUsers.userId, userId));
  }

  private readonly activeBan = db.select().from(bannedUsers).where(and(
    eq(bannedUsers.userId, sql.placeholder('userId')),
    eq(bannedUsers.isActive, true),
    or(isNull(bannedUsers.expiresAt), gt(bannedUsers.expiresAt, sql.placeholder('now')))
  )).prepare('active_ban');

  async getActiveBan(userId: string): Promise<BannedUser | undefined> {
    const [ban] = await this.activeBan.execute({ userId, now: new Date().toISOString() });
    return ban;
  }

  async getAllBannedUsers(): Promise<BannedUser[]> {
    return await db
      .select()
      .from(bannedUsers)
      .where(eq(bannedUsers.isActive, true))
      .orderBy(desc(bannedUsers.bannedAt));
  }

  async createModerationAction(action: InsertModerationAction): Promise<ModerationAction> {
    const [row] = await db.insert(moderationActions)
      .values({ ...action, id: randomUUID(), createdAt: new Date() })
      .returning();
    return row;
  }

  async getActiveRestriction(userId: string): Promise<ModerationAction | undefined> {
    const [row] = await db.select().from(moderationActions)
      .where(and(
        eq(moderationActions.userId, userId),
        eq(moderationActions.action, "restrict"),
        gt(moderationActions.expiresAt, new Date()),
        sql`(${moderationActions.reason} <> ${contactLimitReason} OR ${bothContactCasesOpen})`,
        // A reversal, expiry or deletion of the source ban immediately lifts this limit.
        sql`(${moderationActions.source} <> 'auto' OR ${moderationActions.reason} <> ${evasionReason}
          OR ${activeEvasionRestriction})`,
      ))
      .orderBy(desc(moderationActions.expiresAt))
      .limit(1);
    return row || undefined;
  }

  async getModerationHistory(userId: string): Promise<ModerationAction[]> {
    return await db.select().from(moderationActions)
      .where(eq(moderationActions.userId, userId))
      .orderBy(desc(moderationActions.createdAt));
  }

  async hasEverMessaged(senderId: string, receiverId: string): Promise<boolean> {
    const [row] = await db.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.senderId, senderId), eq(messages.receiverId, receiverId)))
      .limit(1);
    return !!row;
  }

  /** When a chat between two people began: the moment the second of them first wrote. Null until both have. */
  async chattingSince(a: string, b: string): Promise<Date | null> {
    const first = async (from: string, to: string) => (await db.select({ at: messages.createdAt }).from(messages)
      .where(and(eq(messages.senderId, from), eq(messages.receiverId, to)))
      .orderBy(asc(messages.createdAt)).limit(1))[0]?.at;
    const [one, other] = await Promise.all([first(a, b), first(b, a)]);
    if (!one || !other) return null;
    return one > other ? one : other;
  }

  /** Whether `from` has sent `to` at least `count` messages. */
  async hasSentAtLeast(from: string, to: string, count: number): Promise<boolean> {
    const rows = await db.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.senderId, from), eq(messages.receiverId, to))).limit(count);
    return rows.length >= count;
  }

  /** The latest texts (at most 50) `senderId` sent this person since `since`. */
  async recentTextsTo(senderId: string, receiverId: string, since: Date): Promise<string[]> {
    const rows = await db.select({ content: messages.content }).from(messages)
      .where(and(eq(messages.senderId, senderId), eq(messages.receiverId, receiverId), gt(messages.createdAt, since)))
      .orderBy(desc(messages.createdAt))
      .limit(50);
    return rows.map((r) => r.content);
  }

  async getActiveIpBan(ipHash: string): Promise<IpBan | undefined> {
    const [ban] = await db.select().from(ipBans)
      .where(and(eq(ipBans.ipHash, ipHash), gt(ipBans.expiresAt, new Date())))
      .limit(1);
    return ban;
  }

  async createIpBan(ban: { ipHash: string; reason: string; createdBy: string | null; expiresAt: Date }): Promise<IpBan> {
    const [row] = await db.insert(ipBans).values(ban).returning();
    return row;
  }

  async deleteIpBan(id: string): Promise<boolean> {
    const rows = await db.delete(ipBans).where(eq(ipBans.id, id)).returning({ id: ipBans.id });
    return rows.length > 0;
  }

  /** Active network bans for the admin list, newest first, without the hash. */
  async listIpBans(): Promise<Array<Omit<IpBan, "ipHash"> & { accountCount: number }>> {
    return await db
      .select({
        id: ipBans.id,
        reason: ipBans.reason,
        createdBy: ipBans.createdBy,
        expiresAt: ipBans.expiresAt,
        createdAt: ipBans.createdAt,
        accountCount: sql<number>`(SELECT count(*)::int FROM ${users} u WHERE u.signup_ip_hash = ${ipBans.ipHash})`,
      })
      .from(ipBans)
      .where(gt(ipBans.expiresAt, new Date()))
      .orderBy(desc(ipBans.createdAt))
      .limit(500);
  }

  async getSignupIpHash(userId: string): Promise<string | null> {
    const [row] = await db.select({ h: users.signupIpHash }).from(users).where(eq(users.id, userId));
    return row?.h ?? null;
  }

  private sameNetworkSelect() {
    return db
      .select({
        id: users.id,
        username: users.username,
        createdAt: users.createdAt,
        lastActive: users.lastActive,
        isBanned: sql<boolean>`EXISTS (SELECT 1 FROM ${bannedUsers} b WHERE b.user_id = ${users.id}
          AND b.is_active = true AND (b.expires_at IS NULL OR b.expires_at > now()))`,
      })
      .from(users);
  }

  async getUsersBySignupIpHash(ipHash: string, excludeUserId: string, limit = 200): Promise<SameNetworkUser[]> {
    return await this.sameNetworkSelect()
      .where(and(eq(users.signupIpHash, ipHash), ne(users.id, excludeUserId)))
      .orderBy(desc(users.createdAt))
      .limit(limit);
  }

  async getUsersCreatedBetween(from: Date, to: Date, excludeUserId: string, limit = 200): Promise<SameNetworkUser[]> {
    return await this.sameNetworkSelect()
      .where(and(gte(users.createdAt, from), lte(users.createdAt, to), ne(users.id, excludeUserId)))
      .orderBy(desc(users.createdAt))
      .limit(limit);
  }

  // Admin action log methods
  // Fail-soft: audit rows are written AFTER the audited action commits, so a
  // failed audit write must not turn an already-successful admin action into a
  // client-visible 500 (whose retry would then 409). Log and return null.
  async logAdminAction(insertAction: InsertAdminActionLog): Promise<AdminActionLog | null> {
    try {
      const [action] = await db
        .insert(adminActionLogs)
        .values({
          ...insertAction,
          id: randomUUID(),
          createdAt: new Date(),
        })
        .returning();
      return action;
    } catch (error) {
      console.error("Admin audit write failed", safeDbError(error));
      return null;
    }
  }

  async getAdminActions(adminId?: string, limit: number = 100, offset: number = 0): Promise<AdminActionLog[]> {
    const query = db.select().from(adminActionLogs);

    if (adminId) {
      return await query
        .where(eq(adminActionLogs.adminId, adminId))
        .orderBy(desc(adminActionLogs.createdAt))
        .limit(limit)
        .offset(offset);
    }

    return await query
      .orderBy(desc(adminActionLogs.createdAt))
      .limit(limit)
      .offset(offset);
  }

  // Admin-specific query methods
  async getAllUsers(limit: number = 100, offset: number = 0, searchQuery?: string): Promise<User[]> {
    if (searchQuery) {
      // Security: Use parameterized query to prevent SQL injection
      return await db
        .select()
        .from(users)
        .where(ilike(users.username, `%${searchQuery}%`))
        .orderBy(desc(users.createdAt))
        .limit(limit)
        .offset(offset);
    }

    return await db
      .select()
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async getAllUsersWithBanStatus(limit: number = 100, offset: number = 0, searchQuery?: string): Promise<any[]> {
    const baseQuery = db
      .select({
        id: users.id,
        joinedVia: users.joinedVia,
        username: users.username,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
        lastActive: users.lastActive,
        averageRating: users.averageRating,
        ratingCount: users.ratingCount,
        // Ban status fields
        banUserId: bannedUsers.userId,
        banIsActive: bannedUsers.isActive,
        banReason: bannedUsers.reason,
        bannedAt: bannedUsers.bannedAt,
        bannedBy: bannedUsers.bannedBy,
        banExpiresAt: bannedUsers.expiresAt,
        banPolicy: bannedUsers.appealPolicy,
      })
      .from(users)
      .leftJoin(
        bannedUsers,
        eq(users.id, bannedUsers.userId)
      );

    let results;
    if (searchQuery) {
      results = await baseQuery
        .where(ilike(users.username, `%${searchQuery}%`))
        .orderBy(desc(users.createdAt))
        .limit(limit)
        .offset(offset);
    } else {
      results = await baseQuery
        .orderBy(desc(users.createdAt))
        .limit(limit)
        .offset(offset);
    }

    // Process results to compute isBanned
    return results.map(row => {
      const now = new Date();
      const isBanned = !!(
        row.banUserId &&
        row.banIsActive === true &&
        (!row.banExpiresAt || new Date(row.banExpiresAt) > now)
      );

      return {
        id: row.id,
        username: row.username,
        email: row.email,
        firstName: row.firstName,
        lastName: row.lastName,
        avatarUrl: row.avatarUrl,
        createdAt: row.createdAt,
        lastActive: row.lastActive,
        averageRating: row.averageRating,
        ratingCount: row.ratingCount,
        joinedVia: row.joinedVia,
        isBanned,
        banReason: row.banReason,
        bannedAt: row.bannedAt,
        bannedBy: row.bannedBy,
        banExpiresAt: row.banExpiresAt,
        banPolicy: row.banPolicy,
      };
    });
  }

  async getAllPosts(limit: number = 100, offset: number = 0): Promise<PostWithAuthor[]> {
    const results = await db
      .select({
        post: posts,
        author: userColumnsWithoutNetwork,
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .orderBy(desc(posts.createdAt))
      .limit(limit)
      .offset(offset);

    return results.map(({ post, author }) => {
      // Admin-only endpoint; drop the server-only fields (attestation timestamp,
      // how the account joined) so the returned author matches
      // PostWithAuthor.author (Omit<User, "ageAttestedAt" | "joinedVia">).
      const { ageAttestedAt, joinedVia, ...publicAuthor } = author;
      return { ...post, author: publicAuthor };
    });
  }

  async getAllReports(status?: string, limit: number = 100, offset: number = 0, id?: string): Promise<UserReportWithUsers[]> {
    const query = db
      .select({
        report: userReports,
        reporter: userColumnsWithoutNetwork,
        reportedUser: {
          id: sql`reported_user.id`,
          username: sql`reported_user.username`,
          avatarUrl: sql`reported_user.avatar_url`,
          averageRating: sql`reported_user.average_rating`,
          ratingCount: sql`reported_user.rating_count`,
          createdAt: sql`reported_user.created_at`,
        },
      })
      .from(userReports)
      .innerJoin(users, eq(userReports.reporterId, users.id))
      .innerJoin(
        sql`users AS reported_user`,
        sql`${userReports.reportedUserId} = reported_user.id`
      );

    const results = await query.where(and(
      status ? eq(userReports.status, status) : undefined,
      id ? eq(userReports.id, id) : undefined,
    )).orderBy(desc(userReports.reportTimestamp)).limit(limit).offset(offset);

    return results.map((row: any) => ({
      ...row.report,
      reporter: row.reporter,
      reportedUser: row.reportedUser,
    }));
  }

  async getReportById(id: string): Promise<UserReportWithUsers | undefined> {
    const results = await db
      .select({
        report: userReports,
        reporter: userColumnsWithoutNetwork,
        reportedUser: {
          id: sql`reported_user.id`,
          username: sql`reported_user.username`,
          avatarUrl: sql`reported_user.avatar_url`,
          averageRating: sql`reported_user.average_rating`,
          ratingCount: sql`reported_user.rating_count`,
          createdAt: sql`reported_user.created_at`,
        },
      })
      .from(userReports)
      .innerJoin(users, eq(userReports.reporterId, users.id))
      .innerJoin(
        sql`users AS reported_user`,
        sql`${userReports.reportedUserId} = reported_user.id`
      )
      .where(eq(userReports.id, id))
      .limit(1);

    if (results.length === 0) return undefined;
    const row = results[0] as any;
    return { ...row.report, reporter: row.reporter, reportedUser: row.reportedUser };
  }

  async updateReportStatus(
    reportId: string,
    status: string,
    reviewedBy: string,
    adminNotes?: string
  ): Promise<void> {
    await db
      .update(userReports)
      .set({
        status,
        reviewedBy,
        reviewedAt: new Date(),
        adminNotes,
      })
      .where(eq(userReports.id, reportId));
  }

  // Post report admin methods
  async getAllPostReports(status?: string, limit: number = 100, offset: number = 0, id?: string): Promise<PostReportWithDetails[]> {
    const author = alias(users, "post_author");
    const results = await db.select({
      report: postReports,
      reporter: { id: users.id, username: users.username },
      liveId: posts.id, liveContent: posts.content, liveCreatedAt: posts.createdAt,
      snapshot: reportEvidence.content, capturedDate: reportEvidence.messageCreatedAt,
      authorId: author.id, username: author.username, averageRating: author.averageRating,
    }).from(postReports)
      .innerJoin(users, eq(postReports.reporterId, users.id))
      .leftJoin(posts, eq(postReports.postId, posts.id))
      .leftJoin(reportEvidence, and(eq(reportEvidence.reportId, postReports.id),
        eq(reportEvidence.messageId, postReports.postId), eq(reportEvidence.messageType, "post")))
      .leftJoin(author, sql`${author.id} = COALESCE(${reportEvidence.senderId}, ${posts.userId})`)
      .where(and(
        status ? eq(postReports.status, status) : undefined,
        id ? eq(postReports.id, id) : undefined,
      ))
      .orderBy(desc(postReports.reportTimestamp))
      .limit(limit).offset(offset);
    return results.map(row => ({
      ...row.report,
      reporter: row.reporter,
      post: {
        id: row.report.postId,
        deleted: !row.liveId,
        content: row.snapshot ?? row.liveContent,
        createdAt: row.capturedDate ?? row.liveCreatedAt,
        author: { id: row.authorId, username: row.username ?? "Deleted account", averageRating: row.averageRating },
      },
    }));
  }

  async updatePostReportStatus(
    reportId: string,
    status: string,
    reviewedBy: string,
    adminNotes?: string
  ): Promise<void> {
    await db
      .update(postReports)
      .set({
        status,
        reviewedBy,
        reviewedAt: new Date(),
        adminNotes,
      })
      .where(eq(postReports.id, reportId));
  }

  async getPostReportById(reportId: string): Promise<PostReport | null> {
    const [report] = await db.select().from(postReports).where(eq(postReports.id, reportId)).limit(1);
    return report ?? null;
  }

  async deletePost(postId: string, userId?: string, adminId?:string): Promise<boolean> {
    let result;
    if (userId) {
      // User can only delete their own posts
      result = await db
        .delete(posts)
        .where(and(eq(posts.id, postId), eq(posts.userId, userId)))
        .returning();
    } else {
      result = await db.transaction(async tx=>{
        const removed = await tx.delete(posts).where(and(eq(posts.id,postId),
          adminId ? sql`NOT ${connected(adminId,posts.userId.getSQL())}` : undefined)).returning();
        if (removed.length && adminId) await recordExecution(tx,postId,adminId,"remove");
        return removed;
      });
    }

    return result.length > 0;
  }

  // Post like methods
  //
  // The `post_likes` row is the source of truth; `posts.like_count` is a
  // denormalised cache (exactly like `comment_count`). The counter is moved ONLY
  // when a row actually moved — the `post_likes_post_user_uq` unique constraint,
  // not application code, is what makes a repeat or concurrent double-like a
  // no-op. That is why the count can never double-count or go negative here.
  //
  // The one way a row can move WITHOUT going through these two methods is the
  // `ON DELETE CASCADE` on `post_likes.user_id` (account erasure). A cascade runs
  // no application code, so `deleteUserCompletely` decrements the affected posts
  // itself — see the explicit block there.
  async likePost(postId: string, userId: string): Promise<{ liked: boolean; likeCount: number }> {
    return db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(postLikes)
        .values({ postId, userId })
        .onConflictDoNothing({ target: [postLikes.postId, postLikes.userId] })
        .returning();

      if (!inserted) {
        // Already liked: no row moved, so the counter must not move either.
        const [post] = await tx
          .select({ likeCount: posts.likeCount })
          .from(posts)
          .where(eq(posts.id, postId));
        return { liked: false, likeCount: post?.likeCount ?? 0 };
      }

      const [post] = await tx
        .update(posts)
        .set({ likeCount: sql`COALESCE(${posts.likeCount}, 0) + 1` })
        .where(eq(posts.id, postId))
        .returning({ likeCount: posts.likeCount });
      return { liked: true, likeCount: post?.likeCount ?? 0 };
    });
  }

  async unlikePost(postId: string, userId: string): Promise<{ liked: boolean; likeCount: number }> {
    return db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(postLikes)
        .where(and(eq(postLikes.postId, postId), eq(postLikes.userId, userId)))
        .returning();

      if (!deleted) {
        // Wasn't liked: nothing to decrement. GREATEST would floor it anyway,
        // but not touching the counter at all is what keeps it exact.
        const [post] = await tx
          .select({ likeCount: posts.likeCount })
          .from(posts)
          .where(eq(posts.id, postId));
        return { liked: false, likeCount: post?.likeCount ?? 0 };
      }

      const [post] = await tx
        .update(posts)
        .set({ likeCount: sql`GREATEST(COALESCE(${posts.likeCount}, 0) - 1, 0)` })
        .where(eq(posts.id, postId))
        .returning({ likeCount: posts.likeCount });
      return { liked: false, likeCount: post?.likeCount ?? 0 };
    });
  }

  /** Which of `postIds` this user has liked — one query per feed page, not per post. */
  private readonly likedPosts = db.select({ postId: postLikes.postId }).from(postLikes)
    .where(and(eq(postLikes.userId, sql.placeholder('userId')),
      sql`${postLikes.postId} = ANY(${sql.placeholder('postIds')}::uuid[])`))
    .prepare('liked_posts');

  async getLikedPostIds(userId: string, postIds: string[]): Promise<Set<string>> {
    if (!postIds.length) return new Set<string>();
    const rows = await this.likedPosts.execute({ userId, postIds });
    return new Set(rows.map((r) => r.postId));
  }

  // Post comment methods
  async createPostComment(comment: InsertPostComment): Promise<PostComment> {
    return db.transaction(async (tx) => {
      const [newComment] = await tx
        .insert(postComments)
        .values(comment)
        .returning();
      // Keep the denormalised counter in sync so the collapsed post badge updates.
      await tx
        .update(posts)
        .set({ commentCount: sql`${posts.commentCount} + 1` })
        .where(eq(posts.id, comment.postId));
      return newComment;
    });
  }

  async getPostComments(postId: string): Promise<PostCommentWithAuthor[]> {
    const comments = await db
      .select({
        comment: postComments,
        author: userColumnsWithoutNetwork,
      })
      .from(postComments)
      .innerJoin(users, eq(postComments.userId, users.id))
      .where(eq(postComments.postId, postId))
      .orderBy(postComments.createdAt);

    return comments.map(row => ({
      ...row.comment,
      author: row.author,
    }));
  }

  async deletePostComment(commentId: string, userId: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [result] = await tx
        .delete(postComments)
        .where(and(
          eq(postComments.id, commentId),
          eq(postComments.userId, userId)
        ))
        .returning();
      if (result) {
        // Mirror the insert: decrement the counter, floored at 0.
        await tx
          .update(posts)
          .set({ commentCount: sql`GREATEST(${posts.commentCount} - 1, 0)` })
          .where(eq(posts.id, result.postId));
      }
      return !!result;
    });
  }

  async deleteUserCompletely(userId: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.delete(userInterests).where(eq(userInterests.userId, userId));
      
      await tx.delete(posts).where(eq(posts.userId, userId));
      
      await tx.delete(messages).where(
        or(eq(messages.senderId, userId), eq(messages.receiverId, userId))
      );
      
      await tx.delete(anonymousSessions).where(eq(anonymousSessions.userId, userId));
      
      await tx.delete(ignoredUsers).where(
        or(eq(ignoredUsers.userId, userId), eq(ignoredUsers.ignoredUserId, userId))
      );
      
      await tx.delete(userRatings).where(eq(userRatings.conversationPartnerId, userId));
      
      await tx.update(userReports)
        .set({ reviewedBy: null })
        .where(eq(userReports.reviewedBy, userId));
      
      await tx.update(postReports)
        .set({ reviewedBy: null })
        .where(eq(postReports.reviewedBy, userId));
      
      await tx.update(admins)
        .set({ createdBy: null })
        .where(eq(admins.createdBy, userId));
      
      await tx.delete(admins).where(eq(admins.userId, userId));
      
      await tx.delete(csrfTokens).where(eq(csrfTokens.userId, userId));
      
      // The person's own ban record goes with their account. Bans they issued
      // as staff, their action log and alerts about them stay: deleting a
      // moderator must never unban the members they banned or erase the
      // record of what they did. Clear only the link to them, explicitly —
      // never leave this bookkeeping to an FK (see CLAUDE.md). (2026-12-22)
      await tx.delete(bannedUsers).where(eq(bannedUsers.userId, userId));
      await tx.update(bannedUsers).set({ bannedBy: null }).where(eq(bannedUsers.bannedBy, userId));
      await tx.update(adminActionLogs).set({ adminId: null }).where(eq(adminActionLogs.adminId, userId));
      await tx.update(staffAlerts).set({ moderatorId: null }).where(eq(staffAlerts.moderatorId, userId));

      // Explicitly delete the crown-jewel identity/PII rows rather than relying
      // solely on ON DELETE CASCADE — a prod DB predating a migration can be
      // missing an FK, which would silently orphan this PII on erasure (GDPR
      // Art. 17). Belt-and-suspenders; each is user-scoped and idempotent. (audit B5)
      // GDPR: also erase any invite_requests row tied to this account's linked
      // email, so a requester who later registered and deleted their account
      // doesn't leave their email behind in the invite queue forever. The app
      // links an email in user_credentials (users.email is normally empty), so
      // read it there — before that row is deleted below — as the export does.
      const [userRow] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
      const [credRow] = await tx.select({ email: userCredentials.email }).from(userCredentials).where(eq(userCredentials.userId, userId));
      const linkedEmails = Array.from(new Set(
        [userRow?.email, credRow?.email].filter((e): e is string => !!e).map(e => e.toLowerCase()),
      ));
      if (linkedEmails.length > 0) {
        await tx.delete(inviteRequests).where(inArray(inviteRequests.email, linkedEmails));
      }

      await tx.delete(userCredentials).where(eq(userCredentials.userId, userId)); // email + passwordHash
      await tx.delete(magicLinkTokens).where(eq(magicLinkTokens.userId, userId));
      await tx.delete(deviceTokens).where(eq(deviceTokens.userId, userId));
      await tx.delete(appAttestKeys).where(eq(appAttestKeys.userId, userId));

      // This user's likes and comments on OTHER people's posts are cached in
      // `posts.like_count` / `posts.comment_count`. Both `post_likes.user_id` and
      // `post_comments.user_id` are ON DELETE CASCADE, and a cascade fires no
      // application code — so the `tx.delete(users)` below would drop the rows and
      // leave those counters permanently above the real row count (a sticky,
      // compounding drift on posts this user does not even own). Decrement first,
      // then delete the rows explicitly: same belt-and-suspenders rule as the PII
      // rows above — never let an FK cascade do bookkeeping for us.
      //
      // The user's OWN posts are already gone (deleted at the top of this tx), so
      // these two statements only touch posts that survive the erasure.
      await tx.execute(sql`
        UPDATE posts
        SET like_count = GREATEST(COALESCE(posts.like_count, 0) - sub.c, 0)
        FROM (
          SELECT post_id, count(*) AS c FROM post_likes WHERE user_id = ${userId} GROUP BY post_id
        ) sub
        WHERE posts.id = sub.post_id
      `);
      await tx.delete(postLikes).where(eq(postLikes.userId, userId));

      await tx.execute(sql`
        UPDATE posts
        SET comment_count = GREATEST(COALESCE(posts.comment_count, 0) - sub.c, 0)
        FROM (
          SELECT post_id, count(*) AS c FROM post_comments WHERE user_id = ${userId} GROUP BY post_id
        ) sub
        WHERE posts.id = sub.post_id
      `);
      await tx.delete(postComments).where(eq(postComments.userId, userId));

      await tx.delete(userFavorites).where(
        or(eq(userFavorites.userId, userId), eq(userFavorites.favoriteUserId, userId))
      );
      await tx.delete(friendships).where(
        or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId))
      );
      await tx.delete(beanTransactions).where(eq(beanTransactions.userId, userId));
      await tx.delete(userRatings).where(eq(userRatings.raterId, userId)); // ratings this user gave

      await tx.delete(users).where(eq(users.id, userId));
    });
    this.recent?.invalidate();
    sessionCache.invalidateUser(userId); // after commit
  }

  async exportUserData(userId: string): Promise<Record<string, unknown>> {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const interests = await this.getUserInterests(userId);
    const userPosts = await db.select().from(posts).where(eq(posts.userId, userId));
    const userMessages = await db
      .select()
      .from(messages)
      .where(or(eq(messages.senderId, userId), eq(messages.receiverId, userId)));
    const [closed] = await db.select().from(closedInboxes).where(eq(closedInboxes.userId, userId));
    const myDismissals = await db.select({ senderId: chatDismissals.senderId, dismissedAt: chatDismissals.dismissedAt })
      .from(chatDismissals).where(eq(chatDismissals.recipientId, userId));
    const ratingsGiven = await db.select().from(userRatings).where(eq(userRatings.raterId, userId));
    const userComments = await db.select().from(postComments).where(eq(postComments.userId, userId));
    // Article 15: which posts this person liked, and when, is their personal data
    // — even though the likes are never shown to anyone else. Only the caller's
    // own like rows (no other liker is named).
    const likesGiven = await db
      .select({ postId: postLikes.postId, createdAt: postLikes.createdAt })
      .from(postLikes)
      .where(eq(postLikes.userId, userId));
    const cred = await this.getUserCredentialByUserId(userId);
    // Article 15: an invite request submitted with the account's linked email is
    // this person's data too (invite_requests emails are stored lowercased).
    const email = (user?.email ?? cred?.email)?.toLowerCase();
    const [inviteRequest] = email
      ? await db
          .select({
            email: inviteRequests.email,
            message: inviteRequests.message,
            status: inviteRequests.status,
            createdAt: inviteRequests.createdAt,
            reviewedAt: inviteRequests.reviewedAt,
          })
          .from(inviteRequests)
          .where(eq(inviteRequests.email, email))
      : [];

    return {
      exportedAt: new Date().toISOString(),
      // Explicit allow-list of the caller's own profile columns (no `select *`)
      // so future-added columns don't auto-export.
      profile: user
        ? {
            id: user.id,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            profileImageUrl: user.profileImageUrl,
            avatarUrl: user.avatarUrl,
            replitAuthId: user.replitAuthId,
            ageRange: user.ageRange,
            gender: user.gender,
            bio: user.bio,
            latitude: user.latitude,
            longitude: user.longitude,
            district: user.district,
            country: user.country,
            city: user.city,
            joinedVia: user.joinedVia,
            // Personal data held about the person (GDPR Art. 15); the only payload it appears in.
            signupIpHash: user.signupIpHash,
            isRegistered: user.isRegistered,
            lastActive: user.lastActive,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            averageRating: user.averageRating,
            ratingCount: user.ratingCount,
            // The person's own settings and balance (hundredths of a Bean).
            tier: user.tier,
            proExpiresAt: user.proExpiresAt,
            ghostMode: user.ghostMode,
            showOnlineStatus: user.showOnlineStatus,
            beanBalance: user.beanBalance,
          }
        : null,
      account: cred ? { email: cred.email, emailVerified: cred.emailVerified } : null, // no hash/tokens
      interests,
      posts: userPosts,
      comments: userComments,
      likesGiven,
      messages: userMessages,
      dmPrivacy: { allowNewDms: !closed, dismissals: myDismissals },
      ratingsGiven,
      inviteRequest: inviteRequest ?? null,
      // Friends, ignores, favourites, duels, Beans, reports and support
      // requests the person sent, devices registered for notifications.
      ...(await exportExtras(userId)),
    };
  }

  // User credentials methods (email authentication)
  async createUserCredential(credential: InsertUserCredential): Promise<UserCredential> {
    const [userCred] = await db
      .insert(userCredentials)
      .values({
        ...credential,
        id: randomUUID(),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return userCred;
  }

  async getUserCredentialByEmail(email: string): Promise<UserCredential | undefined> {
    const [credential] = await db
      .select()
      .from(userCredentials)
      .where(eq(userCredentials.email, email));
    return credential || undefined;
  }

  // Case-insensitive counterpart of getUserCredentialByEmail. Stored credential
  // emails are case-preserved, so an exact match misses a mixed-case registrant;
  // this compares lower(email) on both sides. Used only by the invite-request
  // already-registered skip — auth flows keep the exact-match variant.
  async getUserCredentialByEmailInsensitive(email: string): Promise<UserCredential | undefined> {
    const [credential] = await db
      .select()
      .from(userCredentials)
      .where(sql`lower(${userCredentials.email}) = lower(${email})`);
    return credential || undefined;
  }

  async getUserCredentialByUserId(userId: string): Promise<UserCredential | undefined> {
    const [credential] = await db
      .select()
      .from(userCredentials)
      .where(eq(userCredentials.userId, userId));
    return credential || undefined;
  }

  async updateUserCredential(userId: string, updates: Partial<InsertUserCredential>): Promise<UserCredential | undefined> {
    const [credential] = await db
      .update(userCredentials)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(userCredentials.userId, userId))
      .returning();
    return credential || undefined;
  }

  async verifyUserEmail(userId: string): Promise<boolean> {
    const result = await db
      .update(userCredentials)
      .set({
        emailVerified: true,
        verificationToken: null,
        verificationTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(userCredentials.userId, userId))
      .returning();
    await db.update(users).set({ isRegistered: true, updatedAt: new Date() }).where(eq(users.id, userId));
    this.recent?.invalidate();
    sessionCache.invalidateUser(userId);
    return result.length > 0;
  }

  async incrementFailedLoginAttempts(userId: string): Promise<void> {
    await db
      .update(userCredentials)
      .set({
        failedLoginAttempts: sql`${userCredentials.failedLoginAttempts} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(userCredentials.userId, userId));
  }

  async resetFailedLoginAttempts(userId: string): Promise<void> {
    await db
      .update(userCredentials)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(userCredentials.userId, userId));
  }

  async lockUserAccount(userId: string, lockDurationMinutes: number): Promise<void> {
    const lockUntil = new Date(Date.now() + lockDurationMinutes * 60 * 1000);
    await db
      .update(userCredentials)
      .set({
        lockedUntil: lockUntil,
        updatedAt: new Date(),
      })
      .where(eq(userCredentials.userId, userId));
  }

  // Magic link methods (passwordless authentication)
  async createMagicLinkToken(token: InsertMagicLinkToken): Promise<MagicLinkToken> {
    const [magicToken] = await db
      .insert(magicLinkTokens)
      .values({
        ...token,
        id: randomUUID(),
        createdAt: new Date(),
      })
      .returning();
    return magicToken;
  }

  async getMagicLinkToken(token: string): Promise<MagicLinkToken | undefined> {
    const [magicToken] = await db
      .select()
      .from(magicLinkTokens)
      .where(and(
        eq(magicLinkTokens.token, token),
        gt(magicLinkTokens.expiresAt, new Date()),
        isNull(magicLinkTokens.usedAt)
      ));
    return magicToken || undefined;
  }

  async useMagicLinkToken(token: string): Promise<boolean> {
    const result = await db
      .update(magicLinkTokens)
      .set({ usedAt: new Date() })
      .where(and(
        eq(magicLinkTokens.token, token),
        isNull(magicLinkTokens.usedAt),
        gt(magicLinkTokens.expiresAt, new Date())
      ))
      .returning();
    return result.length > 0;
  }

  async deleteExpiredMagicLinkTokens(): Promise<void> {
    await db
      .delete(magicLinkTokens)
      .where(lt(magicLinkTokens.expiresAt, new Date()));
  }

  // Bot user methods
  async createBotUser(data: InsertBotUser): Promise<BotUser> {
    const [botUser] = await db
      .insert(botUsers)
      .values({
        ...data,
        id: randomUUID(),
        createdAt: new Date()
      })
      .returning();
    return botUser;
  }

  private readonly botLookup = db.select({ user: users }).from(botUsers)
    .innerJoin(users, eq(botUsers.userId, users.id))
    .where(and(eq(botUsers.botType, sql.placeholder('botType')), eq(botUsers.isActive, true)))
    .limit(1).prepare('active_bot_user');

  // Keep both welcome checks in the bot lookup. The eligibility check
  // runs on every signup or sign-in and never fetches an old message body.
  private readonly welcomeBot = db.select({ user: users }).from(botUsers)
    .innerJoin(users, eq(botUsers.userId, users.id))
    .where(and(eq(botUsers.botType, 'triviabot'), eq(botUsers.isActive, true),
      sql`NOT EXISTS (SELECT FROM ${triviaGameSessions} g
        WHERE g.user_id = ${sql.placeholder('recipient')} AND g.status = 'active')`,
      sql`NOT EXISTS (SELECT FROM ${messages} m
        WHERE m.sender_id = ${botUsers.userId} AND m.receiver_id = ${sql.placeholder('recipient')}
          AND m.created_at > (now() AT TIME ZONE 'UTC') - interval '24 hours')`
    )).limit(1).prepare('welcome_bot');

  async getWelcomeBot(recipient: string): Promise<User | undefined> {
    const [record] = await this.welcomeBot.execute({ recipient });
    return record?.user;
  }

  async getBotUser(botType: string): Promise<User | undefined> {
    const [record] = await this.botLookup.execute({ botType });
    return record?.user;
  }

  async isBotUser(userId: string): Promise<boolean> {
    const [botUser] = await db
      .select()
      .from(botUsers)
      .where(eq(botUsers.userId, userId))
      .limit(1);

    return !!botUser;
  }

  async getBotType(userId: string): Promise<string | null> {
    const [bot] = await db
      .select({ botType: botUsers.botType })
      .from(botUsers)
      .where(eq(botUsers.userId, userId))
      .limit(1);
    return bot?.botType || null;
  }

  // SupportBot FAQ methods
  // Admin and seed code need disabled entries too. User-facing category
  // and search methods must continue filtering by isActive.
  async getAllFaqEntries(): Promise<SupportFaqEntry[]> {
    return await db
      .select()
      .from(supportFaqEntries)
      .orderBy(supportFaqEntries.category, supportFaqEntries.question);
  }

  async getFaqsByCategory(category: string): Promise<SupportFaqEntry[]> {
    return await db
      .select()
      .from(supportFaqEntries)
      .where(and(
        eq(supportFaqEntries.category, category),
        eq(supportFaqEntries.isActive, true)
      ))
      .orderBy(supportFaqEntries.question);
  }

  async searchFaqs(query: string): Promise<SupportFaqEntry[]> {
    const faqs = await db.select().from(supportFaqEntries).where(eq(supportFaqEntries.isActive, true));
    return rankFaqs(query, faqs);
  }

  async createFaqEntry(data: InsertSupportFaqEntry): Promise<SupportFaqEntry> {
    const [faq] = await db
      .insert(supportFaqEntries)
      .values({
        ...data,
        id: randomUUID(),
        createdAt: new Date(),
        updatedAt: new Date()
      })
      .returning();
    return faq;
  }

  async updateFaqEntry(id: string, data: Partial<InsertSupportFaqEntry>): Promise<SupportFaqEntry> {
    const [faq] = await db
      .update(supportFaqEntries)
      .set({
        ...data,
        updatedAt: new Date()
      })
      .where(eq(supportFaqEntries.id, id))
      .returning();
    return faq;
  }

  // SupportBot bug report methods
  async createBugReport(data: InsertSupportBugReport): Promise<SupportBugReport> {
    const [report] = await db
      .insert(supportBugReports)
      .values({
        ...data,
        id: randomUUID(),
        createdAt: new Date(),
        updatedAt: new Date()
      })
      .returning();
    return report;
  }

  async getAllBugReports(filters?: {
    status?: string;
    priority?: string;
    page?: number;
    limit?: number;
  }): Promise<SupportBugReportWithUser[]> {
    const page = filters?.page || 1;
    const limit = filters?.limit || 50;
    const offset = (page - 1) * limit;

    let query = db
      .select({
        id: supportBugReports.id,
        userId: supportBugReports.userId,
        description: supportBugReports.description,
        status: supportBugReports.status,
        priority: supportBugReports.priority,
        adminNotes: supportBugReports.adminNotes,
        createdAt: supportBugReports.createdAt,
        updatedAt: supportBugReports.updatedAt,
        resolvedAt: supportBugReports.resolvedAt,
        user: users
      })
      .from(supportBugReports)
      .leftJoin(users, eq(supportBugReports.userId, users.id));

    // Apply filters
    const conditions: any[] = [];
    if (filters?.status) {
      conditions.push(eq(supportBugReports.status, filters.status));
    }
    if (filters?.priority) {
      conditions.push(eq(supportBugReports.priority, filters.priority));
    }

    if (conditions.length > 0) {
      query = query.where(and(...conditions)) as any;
    }

    const results = await query
      .orderBy(desc(supportBugReports.createdAt))
      .limit(limit)
      .offset(offset);

    return results as SupportBugReportWithUser[];
  }

  async updateBugReportStatus(
    id: string,
    data: {
      status?: string;
      priority?: string;
      adminNotes?: string;
    }
  ): Promise<SupportBugReport> {
    const updateData: any = {
      ...data,
      updatedAt: new Date()
    };

    // Set resolvedAt timestamp when status changes to 'resolved'
    if (data.status === 'resolved') {
      updateData.resolvedAt = new Date();
    }

    const [report] = await db
      .update(supportBugReports)
      .set(updateData)
      .where(eq(supportBugReports.id, id))
      .returning();

    return report;
  }

  // SupportBot feature request methods
  async createFeatureRequest(data: InsertSupportFeatureRequest): Promise<SupportFeatureRequest> {
    const [request] = await db
      .insert(supportFeatureRequests)
      .values({
        ...data,
        id: randomUUID(),
        createdAt: new Date(),
        updatedAt: new Date()
      })
      .returning();
    return request;
  }

  async getAllFeatureRequests(filters?: {
    status?: string;
    priority?: string;
    page?: number;
    limit?: number;
  }): Promise<SupportFeatureRequestWithUser[]> {
    const page = filters?.page || 1;
    const limit = filters?.limit || 50;
    const offset = (page - 1) * limit;

    let query = db
      .select({
        id: supportFeatureRequests.id,
        userId: supportFeatureRequests.userId,
        description: supportFeatureRequests.description,
        status: supportFeatureRequests.status,
        priority: supportFeatureRequests.priority,
        votes: supportFeatureRequests.votes,
        adminNotes: supportFeatureRequests.adminNotes,
        createdAt: supportFeatureRequests.createdAt,
        updatedAt: supportFeatureRequests.updatedAt,
        completedAt: supportFeatureRequests.completedAt,
        user: users
      })
      .from(supportFeatureRequests)
      .leftJoin(users, eq(supportFeatureRequests.userId, users.id));

    // Apply filters
    const conditions: any[] = [];
    if (filters?.status) {
      conditions.push(eq(supportFeatureRequests.status, filters.status));
    }
    if (filters?.priority) {
      conditions.push(eq(supportFeatureRequests.priority, filters.priority));
    }

    if (conditions.length > 0) {
      query = query.where(and(...conditions)) as any;
    }

    const results = await query
      .orderBy(desc(supportFeatureRequests.createdAt))
      .limit(limit)
      .offset(offset);

    return results as SupportFeatureRequestWithUser[];
  }

  async updateFeatureRequestStatus(
    id: string,
    data: {
      status?: string;
      priority?: string;
      adminNotes?: string;
    }
  ): Promise<SupportFeatureRequest> {
    const updateData: any = {
      ...data,
      updatedAt: new Date()
    };

    // Set completedAt timestamp when status changes to 'completed'
    if (data.status === 'completed') {
      updateData.completedAt = new Date();
    }

    const [request] = await db
      .update(supportFeatureRequests)
      .set(updateData)
      .where(eq(supportFeatureRequests.id, id))
      .returning();

    return request;
  }

  async incrementFeatureRequestVotes(id: string): Promise<SupportFeatureRequest> {
    const [request] = await db
      .update(supportFeatureRequests)
      .set({
        votes: sql`${supportFeatureRequests.votes} + 1`,
        updatedAt: new Date()
      })
      .where(eq(supportFeatureRequests.id, id))
      .returning();

    return request;
  }

  // Trivia question methods
  async createTriviaQuestion(data: InsertTriviaQuestion): Promise<TriviaQuestion | undefined> {
    const [question] = await db
      .insert(triviaQuestions)
      .values({
        ...data,
        id: randomUUID(),
        createdAt: new Date(),
        normalizedHash: hashQuestion(data.question)
      })
      .onConflictDoNothing({ target: triviaQuestions.normalizedHash })
      .returning();
    return question || undefined;
  }

  async getTriviaQuestion(id: string): Promise<TriviaQuestion | undefined> {
    const [question] = await db
      .select()
      .from(triviaQuestions)
      .where(eq(triviaQuestions.id, id));
    return question;
  }

  async listTriviaByStatus(status: string, limit = 100): Promise<TriviaQuestion[]> {
    return db.select().from(triviaQuestions)
      .where(eq(triviaQuestions.status, status))
      .orderBy(desc(triviaQuestions.createdAt)).limit(limit);
  }

  async setTriviaStatus(id: string, status: 'published' | 'pending_review' | 'rejected'): Promise<TriviaQuestion | undefined> {
    const [row] = await db.update(triviaQuestions).set({ status }).where(eq(triviaQuestions.id, id)).returning();
    return row || undefined;
  }

  async getRandomQuestion(interest: string, difficulty: string, userId?: string): Promise<TriviaQuestion | undefined> {
    const base = and(
      eq(triviaQuestions.interest, interest),
      eq(triviaQuestions.difficulty, difficulty),
      eq(triviaQuestions.isActive, true),
      eq(triviaQuestions.status, 'published'),
    );
    if (!userId) {
      const [q] = await db.select().from(triviaQuestions).where(base).orderBy(sql`random()`).limit(1);
      return q || undefined;
    }
    // Prefer questions this user has not seen (NULLS FIRST), then least-recently seen.
    const [row] = await db.select({ q: triviaQuestions })
      .from(triviaQuestions)
      .leftJoin(userQuestionHistory, and(
        eq(userQuestionHistory.questionId, triviaQuestions.id),
        eq(userQuestionHistory.userId, userId),
      ))
      .where(base)
      .orderBy(sql`${userQuestionHistory.lastSeenAt} ASC NULLS FIRST`, sql`random()`)
      .limit(1);
    return row?.q || undefined;
  }

  async getTriviaQuestions(filters: {
    interest?: string;
    difficulty?: string;
    isActive?: boolean;
    status?: string;
    page: number;
    limit: number;
  }): Promise<{ questions: TriviaQuestion[]; total: number }> {
    // Build WHERE conditions array
    const conditions = [];
    if (filters.interest) conditions.push(eq(triviaQuestions.interest, filters.interest));
    if (filters.difficulty) conditions.push(eq(triviaQuestions.difficulty, filters.difficulty));
    if (filters.isActive !== undefined) conditions.push(eq(triviaQuestions.isActive, filters.isActive));
    if (filters.status) conditions.push(eq(triviaQuestions.status, filters.status));

    // Get total count
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(triviaQuestions)
      .where(conditions.length > 0 ? and(...conditions) : undefined);

    // Get paginated questions
    const questions = await db
      .select()
      .from(triviaQuestions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(triviaQuestions.createdAt))
      .limit(filters.limit)
      .offset((filters.page - 1) * filters.limit);

    return { questions, total: Number(count) };
  }

  async updateTriviaQuestion(
    id: string,
    updates: Partial<InsertTriviaQuestion>
  ): Promise<TriviaQuestion | undefined> {
    const [updated] = await db
      .update(triviaQuestions)
      .set({ ...updates, createdAt: undefined })
      .where(eq(triviaQuestions.id, id))
      .returning();
    return updated;
  }

  async softDeleteTriviaQuestion(id: string): Promise<boolean> {
    const [result] = await db
      .update(triviaQuestions)
      .set({ isActive: false })
      .where(eq(triviaQuestions.id, id))
      .returning({ id: triviaQuestions.id });
    return !!result;
  }

  async hardDeleteTriviaQuestion(id: string): Promise<boolean> {
    const [result] = await db
      .delete(triviaQuestions)
      .where(eq(triviaQuestions.id, id))
      .returning({ id: triviaQuestions.id });
    return !!result;
  }

  async bulkCreateTriviaQuestions(
    questions: InsertTriviaQuestion[]
  ): Promise<TriviaQuestion[]> {
    const seen = new Set<string>();
    const rows: any[] = [];
    for (const q of questions) {
      const h = hashQuestion(q.question);
      if (seen.has(h)) continue;
      seen.add(h);
      rows.push({ ...q, id: randomUUID(), createdAt: new Date(), normalizedHash: h });
    }
    if (rows.length === 0) return [];
    return await db
      .insert(triviaQuestions)
      .values(rows)
      .onConflictDoNothing({ target: triviaQuestions.normalizedHash })
      .returning();
  }

  async getQuestionStats(): Promise<{
    total: number;
    byInterest: Record<string, number>;
    byDifficulty: Record<string, number>;
    activeCount: number;
  }> {
    const allQuestions = await db.select().from(triviaQuestions);

    const stats = {
      total: allQuestions.length,
      activeCount: allQuestions.filter(q => q.isActive).length,
      byInterest: {} as Record<string, number>,
      byDifficulty: {} as Record<string, number>,
    };

    allQuestions.forEach(q => {
      stats.byInterest[q.interest] = (stats.byInterest[q.interest] || 0) + 1;
      stats.byDifficulty[q.difficulty] = (stats.byDifficulty[q.difficulty] || 0) + 1;
    });

    return stats;
  }

  async getAllTriviaQuestions(): Promise<{ question: string }[]> {
    return await db
      .select({ question: triviaQuestions.question })
      .from(triviaQuestions)
      .where(eq(triviaQuestions.isActive, true));
  }

  // Game session methods
  async createGameSession(userId: string, activeInterests?: string[] | null): Promise<TriviaGameSession> {
    const [session] = await db
      .insert(triviaGameSessions)
      .values({
        id: randomUUID(),
        userId,
        currentDifficulty: 'easy',
        activeInterests: activeInterests || null,
        score: 0,
        correctStreak: 0,
        totalQuestionsAnswered: 0,
        status: 'active',
        startedAt: new Date(),
        lastActivityAt: new Date()
      })
      .returning();
    return session;
  }

  async getActiveGameSession(userId: string): Promise<TriviaGameSession | undefined> {
    const [session] = await db
      .select()
      .from(triviaGameSessions)
      .where(and(
        eq(triviaGameSessions.userId, userId),
        eq(triviaGameSessions.status, 'active')
      ))
      .orderBy(desc(triviaGameSessions.startedAt))
      .limit(1);

    return session;
  }

  // Most recent session of ANY status (active / completed / expired). Used to
  // tell a late answer to a sweep-expired round apart from idle chatter, so the
  // bot can explain why the answer wasn't scored instead of showing the generic
  // prompt.
  async getMostRecentGameSession(userId: string): Promise<TriviaGameSession | undefined> {
    const [session] = await db
      .select()
      .from(triviaGameSessions)
      .where(eq(triviaGameSessions.userId, userId))
      .orderBy(desc(triviaGameSessions.startedAt))
      .limit(1);

    return session;
  }

  async getGameSession(sessionId: string): Promise<TriviaGameSession | undefined> {
    const [session] = await db
      .select()
      .from(triviaGameSessions)
      .where(eq(triviaGameSessions.id, sessionId));
    return session;
  }

  async updateGameSession(sessionId: string, updates: Partial<TriviaGameSession>): Promise<void> {
    await db
      .update(triviaGameSessions)
      .set(updates)
      .where(eq(triviaGameSessions.id, sessionId));
  }

  async endGameSession(sessionId: string): Promise<void> {
    await db
      .update(triviaGameSessions)
      .set({
        status: 'completed',
        completedAt: new Date()
      })
      .where(eq(triviaGameSessions.id, sessionId));
  }

  // Answer methods
  async recordAnswer(
    sessionId: string,
    questionId: string,
    userAnswer: string,
    isCorrect: boolean,
    difficulty: string
  ): Promise<TriviaAnswer> {
    const [answer] = await db
      .insert(triviaAnswers)
      .values({
        id: randomUUID(),
        sessionId,
        questionId,
        userAnswer,
        isCorrect,
        difficultyAtTime: difficulty,
        answeredAt: new Date()
      })
      .returning();
    return answer;
  }

  // ── Duel game-stats & duel methods (Tasks 5-7) ──────────────────────────

  async getOrCreateUserGameStats(userId: string): Promise<UserGameStats> {
    const [existing] = await db.select().from(userGameStats).where(eq(userGameStats.userId, userId)).limit(1);
    if (existing) return existing;
    const [created] = await db.insert(userGameStats).values({ userId }).returning();
    return created;
  }

  async updateUserGameStats(userId: string, patch: Partial<UserGameStats>): Promise<UserGameStats> {
    const [updated] = await db.update(userGameStats).set({ ...patch, updatedAt: new Date() }).where(eq(userGameStats.userId, userId)).returning();
    return updated;
  }

  // Atomically write both players' participant rating snapshots + stats updates,
  // so a completed duel never persists a partial rating settlement.
  async persistDuelSettlement(input: {
    duelId: string;
    a: { userId: string; participant: Partial<DuelParticipant>; stats: Partial<UserGameStats> };
    b: { userId: string; participant: Partial<DuelParticipant>; stats: Partial<UserGameStats> };
    categoryStats?: CategoryStatDelta[];
  }): Promise<void> {
    await db.transaction(async (tx) => {
      for (const side of [input.a, input.b]) {
        await tx.update(duelParticipants).set(side.participant)
          .where(and(eq(duelParticipants.duelId, input.duelId), eq(duelParticipants.userId, side.userId)));
        await tx.update(userGameStats).set({ ...side.stats, updatedAt: new Date() })
          .where(eq(userGameStats.userId, side.userId));
      }
      if (input.categoryStats && input.categoryStats.length > 0) {
        await this.applyCategoryStatDeltas(tx as unknown as typeof db, input.categoryStats, new Date());
      }
    });
  }

  // Apply per-(user, interest) duel aggregates. `ex` lets the duel-settlement
  // transaction reuse this atomically; standalone calls pass `db`.
  private async applyCategoryStatDeltas(
    ex: typeof db, deltas: CategoryStatDelta[], now: Date,
  ): Promise<void> {
    for (const d of deltas) {
      await ex.insert(userCategoryStats).values({
        userId: d.userId, interest: d.interest,
        answerCount: d.answers, correctCount: d.correct,
        duelsPlayed: 1, lastQualifyingDuelAt: now, updatedAt: now,
      }).onConflictDoUpdate({
        target: [userCategoryStats.userId, userCategoryStats.interest],
        set: {
          answerCount: sql`${userCategoryStats.answerCount} + ${d.answers}`,
          correctCount: sql`${userCategoryStats.correctCount} + ${d.correct}`,
          duelsPlayed: sql`${userCategoryStats.duelsPlayed} + 1`,
          lastQualifyingDuelAt: now, updatedAt: now,
        },
      });
    }
  }

  async upsertUserCategoryStats(deltas: CategoryStatDelta[], now: Date = new Date()): Promise<void> {
    if (deltas.length === 0) return;
    await this.applyCategoryStatDeltas(db, deltas, now);
  }

  async getUserCategoryStats(userId: string): Promise<UserCategoryStats[]> {
    return db.select().from(userCategoryStats).where(eq(userCategoryStats.userId, userId));
  }

  async getCategoryStatsForUsers(userIds: string[]): Promise<Array<UserCategoryStats & { isRegistered: boolean }>> {
    if (userIds.length === 0) return [];
    const rows = await db.select({ stat: userCategoryStats, isRegistered: users.isRegistered })
      .from(userCategoryStats)
      .innerJoin(users, eq(users.id, userCategoryStats.userId))
      .where(inArray(userCategoryStats.userId, userIds));
    return rows.map((r) => ({ ...r.stat, isRegistered: r.isRegistered ?? false }));
  }

  // Answered rows only: reveal-only rows (answeredAt IS NULL) never count.
  async getDuelAnswerInterestRows(duelId: string): Promise<{ userId: string; interest: string; isCorrect: boolean }[]> {
    return db.select({
      userId: duelAnswers.userId,
      interest: triviaQuestions.interest,
      isCorrect: duelAnswers.isCorrect,
    })
      .from(duelAnswers)
      .innerJoin(triviaQuestions, eq(triviaQuestions.id, duelAnswers.questionId))
      .where(and(eq(duelAnswers.duelId, duelId), isNotNull(duelAnswers.answeredAt)));
  }

  async createDuel(duel: InsertDuel): Promise<Duel> {
    const [created] = await db.insert(duels).values(duel).returning();
    return created;
  }

  // Atomically create a duel and its participant rows so a mid-seed failure
  // never leaves a half-seeded duel (no orphan duel, no partial participants).
  async createDuelWithParticipants(input: {
    duel: InsertDuel;
    participants: { userId: string; ratingBefore: number }[];
  }): Promise<Duel> {
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(duels).values(input.duel).returning();
      for (const p of input.participants) {
        await tx.insert(duelParticipants)
          .values({ duelId: created.id, userId: p.userId, ratingBefore: p.ratingBefore });
      }
      return created;
    });
  }

  async getDuel(id: string): Promise<Duel | undefined> {
    const [row] = await db.select().from(duels).where(eq(duels.id, id)).limit(1);
    return row || undefined;
  }

  async updateDuel(id: string, patch: Partial<Duel>): Promise<Duel> {
    const [row] = await db.update(duels).set(patch).where(eq(duels.id, id)).returning();
    return row;
  }

  // Only transitions a NON-terminal duel to completed; returns the row if THIS
  // call won the race, undefined if it was already completed/expired.
  async claimDuelCompletion(duelId: string, winnerId: string | null): Promise<Duel | undefined> {
    const [row] = await db.update(duels)
      .set({ status: "completed", winnerId, completedAt: new Date() })
      .where(and(
        eq(duels.id, duelId),
        inArray(duels.status, ["pending", "active", "awaiting_opponent"]),
      ))
      .returning();
    return row || undefined;
  }

  // Returns the row if it was still non-terminal (and is now expired), else undefined.
  // `winnerId` records a forfeit win (the sole finisher) on the expired row; pass
  // null/omit for a no-contest draw. Ratings/stats are deliberately NOT touched
  // on expiry — a forfeit changes only the displayed outcome, never Glicko/W-L.
  async expireDuelIfActive(duelId: string, winnerId: string | null = null, categoryStats: CategoryStatDelta[] = []): Promise<Duel | undefined> {
    return db.transaction(async (tx) => {
      const [row] = await tx.update(duels)
        .set({ status: "expired", completedAt: new Date(), winnerId })
        .where(and(
          eq(duels.id, duelId),
          inArray(duels.status, ["pending", "active", "awaiting_opponent"]),
        ))
        .returning();
      // Apply badge aggregates only if THIS call claimed the expiry (returned a
      // row) — in the same transaction as the status flip, so a committed expiry
      // can never persist without its category stats, and a concurrent expiry
      // that loses the race writes nothing (no double-count).
      if (row && categoryStats.length > 0) {
        await this.applyCategoryStatDeltas(tx as unknown as typeof db, categoryStats, new Date());
      }
      return row || undefined;
    });
  }

  async listDuelsForUser(userId: string): Promise<Duel[]> {
    return db.select().from(duels)
      .where(or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)))
      .orderBy(desc(duels.createdAt)).limit(50);
  }

  // Count this challenger's still-open (non-terminal) duels against one opponent.
  // Used to cap challenge spam toward a single player.
  async countOpenDuelsBetween(challengerId: string, opponentId: string): Promise<number> {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(duels)
      .where(and(
        eq(duels.challengerId, challengerId),
        eq(duels.opponentId, opponentId),
        inArray(duels.status, ["pending", "active", "awaiting_opponent"]),
      ));
    return row?.n ?? 0;
  }

  async addDuelParticipant(p: { duelId: string; userId: string; ratingBefore?: number }): Promise<DuelParticipant> {
    const [row] = await db.insert(duelParticipants)
      .values({ duelId: p.duelId, userId: p.userId, ratingBefore: p.ratingBefore ?? null })
      .returning();
    return row;
  }

  async getDuelParticipants(duelId: string): Promise<DuelParticipant[]> {
    return db.select().from(duelParticipants).where(eq(duelParticipants.duelId, duelId));
  }

  async markParticipantAttested(duelId: string, userId: string): Promise<void> {
    await db.update(duelParticipants).set({ earnAttested: true })
      .where(and(eq(duelParticipants.duelId, duelId), eq(duelParticipants.userId, userId)));
  }

  async updateDuelParticipant(duelId: string, userId: string, patch: Partial<DuelParticipant>): Promise<DuelParticipant> {
    const [row] = await db.update(duelParticipants).set(patch)
      .where(and(eq(duelParticipants.duelId, duelId), eq(duelParticipants.userId, userId))).returning();
    return row;
  }

  // Upsert-on-conflict: returns null if the (duel,user,question) row already exists.
  // This + the unique constraint enforce one-shot answering at the DB level.
  async recordDuelAnswer(a: { duelId: string; userId: string; questionId: string; selectedAnswer: string; isCorrect: boolean; serverRevealedAt: Date; answeredAt: Date | null; pointsAwarded: number; }, proof?: { first: boolean; verified: boolean }): Promise<DuelAnswer | null> {
    return db.transaction(async tx => {
      const [row] = await tx.insert(duelAnswers).values(a)
        .onConflictDoNothing({ target: [duelAnswers.duelId, duelAnswers.userId, duelAnswers.questionId] })
        .returning();
      // Only the first successful reveal may opt a run into ranked play.
      if (proof && (!proof.verified || (row && proof.first))) {
        await tx.update(duelParticipants).set({ earnAttested: proof.verified })
          .where(and(eq(duelParticipants.duelId, a.duelId), eq(duelParticipants.userId, a.userId),
            isNull(duelParticipants.finishedAt)));
      }
      return row ?? null;
    });
  }

  async finalizeDuelAnswer(duelId: string, userId: string, questionId: string, patch: { selectedAnswer: string; isCorrect: boolean; answeredAt: Date; pointsAwarded: number }, verified: boolean): Promise<DuelAnswer | undefined> {
    return db.transaction(async tx => {
      const [row] = await tx.update(duelAnswers).set(patch)
        .where(and(eq(duelAnswers.duelId, duelId), eq(duelAnswers.userId, userId),
          eq(duelAnswers.questionId, questionId), isNull(duelAnswers.answeredAt))).returning();
      if (row && !verified) {
        await tx.update(duelParticipants).set({ earnAttested: false })
          .where(and(eq(duelParticipants.duelId, duelId), eq(duelParticipants.userId, userId)));
      }
      return row;
    });
  }

  async getDuelAnswers(duelId: string, userId: string): Promise<DuelAnswer[]> {
    return db.select().from(duelAnswers)
      .where(and(eq(duelAnswers.duelId, duelId), eq(duelAnswers.userId, userId)));
  }

  async getExpiredActiveDuels(now: Date): Promise<Duel[]> {
    return db.select().from(duels)
      .where(and(inArray(duels.status, ['pending', 'active', 'awaiting_opponent']), lt(duels.expiresAt, now)));
  }

  async pickDuelQuestionIds(categories: string[], count: number, excludeForUserId?: string, opts?: { strictCategory?: boolean; opponentId?: string | null }): Promise<string[]> {
    const cats = categories.length > 0 ? categories : undefined;
    const servable = and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published'));
    const where = cats ? and(servable, inArray(triviaQuestions.interest, cats)) : servable;

    let rows: { id: string }[];
    if (excludeForUserId) {
      rows = await db.select({ id: triviaQuestions.id })
        .from(triviaQuestions)
        .leftJoin(userQuestionHistory, and(
          eq(userQuestionHistory.questionId, triviaQuestions.id),
          inArray(userQuestionHistory.userId, opts?.opponentId ? [excludeForUserId, opts.opponentId] : [excludeForUserId]),
        ))
        .where(where)
        .groupBy(triviaQuestions.id)
        .orderBy(sql`max(${userQuestionHistory.lastSeenAt}) ASC NULLS FIRST`, sql`random()`)
        .limit(count);
    } else {
      rows = await db.select({ id: triviaQuestions.id }).from(triviaQuestions)
        .where(where).orderBy(sql`random()`).limit(count);
    }
    const ids = rows.map(r => r.id);
    // Top up to `count` if the primary pick came up short. For an explicitly
    // requested category (strictCategory) the backfill stays WITHIN that
    // category — never leak off-category questions into a category-restricted
    // duel; if the category is too thin, return fewer and let the caller fail
    // cleanly. Interest-based selection keeps the global backfill so a user with
    // only thin interests can still start a duel.
    if (ids.length < count) {
      const backfillWhere = opts?.strictCategory && cats ? where : servable;
      const extra = await db.select({ id: triviaQuestions.id }).from(triviaQuestions)
        .where(backfillWhere).orderBy(sql`random()`).limit(count * 2);
      for (const r of extra) { if (ids.length >= count) break; if (!ids.includes(r.id)) ids.push(r.id); }
    }
    return ids.slice(0, count);
  }

  async findDuelOpponentCandidates(excludeUserId: string, minRating: number, maxRating: number, limit: number): Promise<{ userId: string; lastActive: Date | null }[]> {
    // Start FROM users (LEFT JOIN stats) so brand-new/unrated users are matchable,
    // not just those with an existing stats row. Coalesce the rating to the
    // default for the band filter. Only match users active within a recency
    // window so we don't create async duels against long-dead accounts.
    const ACTIVE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000; // only match users active in the last 14 days
    const since = new Date(Date.now() - ACTIVE_WINDOW_MS);
    const rows = await db
      .select({ userId: users.id, lastActive: users.lastActive })
      .from(users)
      .leftJoin(userGameStats, eq(userGameStats.userId, users.id))
      .leftJoin(botUsers, eq(botUsers.userId, users.id))
      .where(and(
        ne(users.id, excludeUserId),
        isNull(botUsers.userId),
        gt(users.lastActive, since),
        // Never pair two people when either has blocked the other.
        sql`NOT EXISTS (SELECT 1 FROM ${ignoredUsers} iu WHERE
              (iu.user_id = ${excludeUserId} AND iu.ignored_user_id = ${users.id})
           OR (iu.user_id = ${users.id} AND iu.ignored_user_id = ${excludeUserId}))`,
        // Never offer someone you already have an open duel with, either way
        // (walkthrough 2026-12-17: "Find a duel" matched the same person twice).
        sql`NOT EXISTS (SELECT 1 FROM ${duels} od WHERE
              od.status IN ('pending', 'active', 'awaiting_opponent')
              AND ((od.challenger_id = ${excludeUserId} AND od.opponent_id = ${users.id})
                OR (od.challenger_id = ${users.id} AND od.opponent_id = ${excludeUserId})))`,
        // band on coalesced rating (default 1500 when no stats row yet)
        sql`COALESCE(${userGameStats.glickoRating}, 1500) > ${minRating}`,
        sql`COALESCE(${userGameStats.glickoRating}, 1500) < ${maxRating}`,
      ))
      .orderBy(desc(users.lastActive))
      .limit(limit);
    return rows;
  }

  /**
   * A question was put in front of a player (TriviaBot round or duel). Updates
   * the player's history and the question's own `last_served_at`, which tells
   * the operator which questions are in use and which are never reached.
   */
  async recordQuestionSeen(userId: string, questionId: string): Promise<void> {
    const now = new Date();
    await db.insert(userQuestionHistory)
      .values({ userId, questionId, timesSeen: 1, lastSeenAt: now })
      .onConflictDoUpdate({
        target: [userQuestionHistory.userId, userQuestionHistory.questionId],
        set: { timesSeen: sql`${userQuestionHistory.timesSeen} + 1`, lastSeenAt: now },
      });
    await db.update(triviaQuestions).set({ lastServedAt: now }).where(eq(triviaQuestions.id, questionId));
  }

  async getSeenQuestionIds(userId: string): Promise<string[]> {
    const rows = await db.select({ questionId: userQuestionHistory.questionId })
      .from(userQuestionHistory).where(eq(userQuestionHistory.userId, userId));
    return rows.map(r => r.questionId);
  }

  async createAppAttestKey(input: { userId: string; keyId: string; publicKey: string; signCount: number }): Promise<void> {
    await db.insert(appAttestKeys)
      .values({ userId: input.userId, keyId: input.keyId, publicKey: input.publicKey, signCount: input.signCount })
      .onConflictDoUpdate({
        target: appAttestKeys.keyId,
        set: { publicKey: input.publicKey, signCount: input.signCount, lastUsedAt: new Date() },
      });
  }

  async getAppAttestKey(keyId: string): Promise<{ id: string; userId: string; keyId: string; publicKey: string; signCount: number } | undefined> {
    const [row] = await db.select().from(appAttestKeys).where(eq(appAttestKeys.keyId, keyId));
    return row || undefined;
  }

  // Race-safe counter advance: succeeds on equal-or-forward (idempotent retries),
  // fails on a strictly-decreasing count (cloned/rolled-back key) or a missing key.
  async advanceAppAttestSignCount(keyId: string, newCount: number): Promise<boolean> {
    const [row] = await db.update(appAttestKeys)
      .set({ signCount: newCount, lastUsedAt: new Date() })
      .where(and(eq(appAttestKeys.keyId, keyId), lte(appAttestKeys.signCount, newCount)))
      .returning({ id: appAttestKeys.id });
    return !!row;
  }

  async createAppAttestChallenge(input: { challenge: string; userId: string; expiresAt: Date }): Promise<void> {
    await db.insert(appAttestChallenges).values(input);
  }

  // Atomic single-use: deletes and returns true only if a live challenge for this user existed.
  async consumeAppAttestChallenge(challenge: string, userId: string): Promise<boolean> {
    const [row] = await db.delete(appAttestChallenges)
      .where(and(
        eq(appAttestChallenges.challenge, challenge),
        eq(appAttestChallenges.userId, userId),
        gt(appAttestChallenges.expiresAt, new Date()),
      ))
      .returning({ id: appAttestChallenges.id });
    return !!row;
  }

  // ===== Friendships =====

  // Any row in either direction (tests + delete assertions). NOT used for status —
  // a pair can have two rows, so status uses the directed lookups below.
  async getFriendshipBetween(a: string, b: string): Promise<Friendship | undefined> {
    const [row] = await db.select().from(friendships).where(or(
      and(eq(friendships.requesterId, a), eq(friendships.addresseeId, b)),
      and(eq(friendships.requesterId, b), eq(friendships.addresseeId, a)),
      // The friendship itself before a lock left in the other direction.
    )).orderBy(desc(eq(friendships.status, "accepted")));
    return row || undefined;
  }

  async getDirectedFriendship(requesterId: string, addresseeId: string): Promise<Friendship | undefined> {
    const [row] = await db.select().from(friendships)
      .where(and(eq(friendships.requesterId, requesterId), eq(friendships.addresseeId, addresseeId)));
    return row || undefined;
  }

  // Undefined when a row already stands in this direction: a request sent twice,
  // or a "no" that came in a moment ago.
  async createFriendRequest(requesterId: string, addresseeId: string): Promise<Friendship | undefined> {
    return db.transaction(async (tx) => {
      // Two old declines, one each way (possible before 2027-01-02): the one
      // that no longer counts makes room. See getFriendState.
      await tx.delete(friendships).where(and(
        eq(friendships.requesterId, requesterId), eq(friendships.addresseeId, addresseeId),
        inArray(friendships.status, FRIEND_REQUEST_LOCKS),
        sql`EXISTS (SELECT 1 FROM friendships later
          WHERE later.requester_id = ${addresseeId} AND later.addressee_id = ${requesterId}
            AND later.status IN ('declined', 'removed')
            AND coalesce(later.responded_at, 'epoch') >= coalesce(${friendships.respondedAt}, 'epoch'))`,
      ));
      const [row] = await tx.insert(friendships)
        .values({ requesterId, addresseeId, status: "pending" })
        .onConflictDoNothing().returning();
      return row || undefined;
    });
  }

  // Status-guarded claim: only the addressee transitions a pending row to accepted.
  async acceptFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined> {
    return db.transaction(async (tx) => {
      const [asked] = await tx.select({ requesterId: friendships.requesterId }).from(friendships)
        .where(and(eq(friendships.id, id), eq(friendships.addresseeId, addresseeId)));
      if (!asked) return undefined;
      await lockFriendRows(tx, asked.requesterId, addresseeId);
      const [row] = await tx.update(friendships)
        .set({ status: "accepted", respondedAt: new Date() })
        .where(and(eq(friendships.id, id), eq(friendships.addresseeId, addresseeId), eq(friendships.status, "pending")))
        .returning();
      if (!row) return undefined;
      await tx.delete(friendships).where(and(
        eq(friendships.requesterId, addresseeId), eq(friendships.addresseeId, row.requesterId),
      ));
      return row;
    });
  }

  // Declining leaves the row: it stops this requester from asking again. The
  // decliner gets their own option back, whatever was on record against them.
  async declineFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined> {
    return db.transaction(async (tx) => {
      const [asked] = await tx.select({ requesterId: friendships.requesterId }).from(friendships)
        .where(and(eq(friendships.id, id), eq(friendships.addresseeId, addresseeId)));
      if (!asked) return undefined;
      await lockFriendRows(tx, asked.requesterId, addresseeId);
      const [row] = await tx.update(friendships)
        .set({ status: "declined", respondedAt: new Date() })
        .where(and(eq(friendships.id, id), eq(friendships.addresseeId, addresseeId), eq(friendships.status, "pending")))
        .returning();
      if (!row) return undefined;
      await tx.delete(friendships).where(and(
        eq(friendships.requesterId, addresseeId), eq(friendships.addresseeId, row.requesterId),
        inArray(friendships.status, FRIEND_REQUEST_LOCKS),
      ));
      return row;
    });
  }

  // `userId` ends the friendship. Afterwards only they can ask again: a
  // `removed` row stands in the direction of the person who was removed.
  async endFriendship(userId: string, friendId: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const between = or(
        and(eq(friendships.requesterId, userId), eq(friendships.addresseeId, friendId)),
        and(eq(friendships.requesterId, friendId), eq(friendships.addresseeId, userId)),
      );
      const ended = await tx.delete(friendships)
        .where(and(between, eq(friendships.status, "accepted"))).returning({ id: friendships.id });
      if (ended.length === 0) return false;
      await tx.delete(friendships).where(between);
      await tx.insert(friendships)
        .values({ requesterId: friendId, addresseeId: userId, status: "removed", respondedAt: new Date() });
      return true;
    });
  }

  // Takes back a request that has no answer yet, and nothing else: a lock in
  // either direction stays.
  async withdrawFriendRequest(requesterId: string, addresseeId: string): Promise<boolean> {
    const gone = await db.delete(friendships).where(and(
      eq(friendships.requesterId, requesterId), eq(friendships.addresseeId, addresseeId),
      eq(friendships.status, "pending"),
    )).returning({ id: friendships.id });
    return gone.length > 0;
  }

  async listFriends(userId: string): Promise<User[]> {
    const rows = await db.select().from(friendships)
      .where(and(eq(friendships.status, "accepted"),
        or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId))));
    const otherIds = rows.map(r => r.requesterId === userId ? r.addresseeId : r.requesterId);
    if (otherIds.length === 0) return [];
    return db.select().from(users).where(inArray(users.id, otherIds));
  }

  async listIncomingRequestsPending(userId: string): Promise<User[]> {
    const rows = await db.select().from(friendships)
      .where(and(eq(friendships.addresseeId, userId), eq(friendships.status, "pending")));
    const requesterIds = rows.map(r => r.requesterId);
    if (requesterIds.length === 0) return [];
    return db.select().from(users).where(inArray(users.id, requesterIds));
  }

  // Deterministic with dual rows: accepted (either) > outgoing pending > incoming
  // pending > none; declined rows read as 'none'.
  async getFriendState(userId: string, otherId: string): Promise<FriendState> {
    const out = await this.getDirectedFriendship(userId, otherId);
    const inc = await this.getDirectedFriendship(otherId, userId);
    if (out?.status === "accepted" || inc?.status === "accepted") return { status: "friends", canRequest: false };
    if (out?.status === "pending") return { status: "pending_out", canRequest: false };
    if (inc?.status === "pending") return { status: "pending_in", canRequest: false };
    const lockedAt = (row?: Friendship) =>
      row && FRIEND_REQUEST_LOCKS.includes(row.status) ? row.respondedAt?.getTime() ?? 0 : null;
    const mine = lockedAt(out);
    const theirs = lockedAt(inc);
    // With a lock each way only the later one counts, so a pair is never stuck.
    return { status: "none", canRequest: mine === null || (theirs !== null && theirs >= mine) };
  }

  async countFriends(userId: string): Promise<number> {
    const [row] = await db.select({ c: count() }).from(friendships)
      .where(and(eq(friendships.status, "accepted"),
        or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId))));
    return Number(row?.c ?? 0);
  }
}

export const storage = new DatabaseStorage();