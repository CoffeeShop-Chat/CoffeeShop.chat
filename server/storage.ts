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
  userFavorites,
  userRatings,
  userReports,
  postReports,
  csrfTokens,
  rateLimits,
  admins,
  bannedUsers,
  adminActionLogs,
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
import { isUniqueViolation } from "./pgErrors";
import { eq, and, desc, sql, ne, inArray, notInArray, lt, lte, or, gt, isNull, isNotNull, ilike, count } from 'drizzle-orm';
import { randomUUID, randomBytes, timingSafeEqual } from "crypto";
import { hashQuestion } from './triviaDeduplication';
import { hasProAccess } from './entitlements';
import { snapCoord } from './locationPrivacy';
import { applyBeanDelta, PRO_PLAN_COST_CB, PRO_PLAN_DAYS } from "./beanLedger";
import type { CategoryStatDelta } from "./badges";

// Security: Round coordinates to ~1.1km precision for privacy protection
// 0.01 degrees ≈ 1.1 kilometers at the equator (increased from 0.001 for better privacy)
function roundCoordinate(coord: number | null | undefined): number | null {
  if (coord === null || coord === undefined) return null;
  return Math.round(coord * 100) / 100;
}

export interface IStorage {
  // User methods
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserBySessionToken(token: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<InsertUser>): Promise<User | undefined>;
  getAllUsersWithoutAvatars(): Promise<User[]>;
  getUsersWithinRadius(lat: number, lng: number, radiusKm: number): Promise<UserWithInterests[]>;
  getMatchCandidates(userId: string, lat: number, lng: number, radiusKm: number): Promise<UserWithInterests[]>;
  getUsersByDistrict(district: string): Promise<UserWithInterests[]>; // Deprecated
  getUsersByCity(country: string, city: string): Promise<UserWithInterests[]>;
  updateUserLastActive(id: string): Promise<void>;
  
  // Interest methods
  getUserInterests(userId: string): Promise<string[]>;
  setUserInterests(userId: string, interests: string[]): Promise<void>;
  
  // Anonymous session methods
  createAnonymousSession(session: InsertAnonymousSession): Promise<AnonymousSession>;
  getAnonymousSession(token: string): Promise<AnonymousSession | undefined>;
  deleteAnonymousSession(token: string): Promise<void>;
  deleteExpiredAnonymousSessions(): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;
  
  // Post methods
  createPost(post: InsertPost): Promise<Post>;
  getLocalPosts(lat?: number, lng?: number, radiusKm?: number, limit?: number, country?: string, city?: string): Promise<PostWithAuthor[]>;
  getGlobalPosts(limit?: number, onlyPostsWithoutLocation?: boolean): Promise<PostWithAuthor[]>;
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
  markMessagesAsRead(senderId: string, receiverId: string): Promise<void>;
  getUnreadMessageCount(userId: string): Promise<number>;
  
  // Ignore methods
  ignoreUser(userId: string, ignoredUserId: string): Promise<void>;
  unignoreUser(userId: string, ignoredUserId: string): Promise<void>;
  getIgnoredUsers(userId: string): Promise<string[]>;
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
  reportUserDetailed(reporterId: string, reportedUserId: string, reasons: string[], customReason?: string | null, timestamp?: string, contextType?: string): Promise<UserReport>;
  getReportedUsers(reporterId: string): Promise<string[]>;

  // Moderation: evidence capture + enforcement ladder
  captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages?: number): Promise<number>;
  getReportEvidence(reportId: string): Promise<ReportEvidence[]>;
  createModerationAction(action: InsertModerationAction): Promise<ModerationAction>;
  getActiveRestriction(userId: string): Promise<ModerationAction | undefined>;
  getModerationHistory(userId: string): Promise<ModerationAction[]>;
  hasEverMessaged(senderId: string, receiverId: string): Promise<boolean>;
  purgeExpiredReportEvidence(olderThanDays?: number): Promise<number>;

  // CSRF token methods (replaces in-memory storage)
  generateCsrfToken(userId: string): Promise<string>;
  validateCsrfToken(userId: string, token: string): Promise<boolean>;
  cleanupExpiredCsrfTokens(): Promise<void>;
  
  // Rate limiting methods (replaces in-memory storage)
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean>;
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
  getAdminSession(token: string): Promise<{ admin: Admin; session: AdminSession } | undefined>;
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
  banUserWithHistory(insertBan: InsertBannedUser, historyMeta: { reason: string; reportId?: string | null; createdBy: string }): Promise<BannedUser>;
  unbanUser(userId: string): Promise<void>;
  getActiveBan(userId: string): Promise<BannedUser | undefined>;
  getAllBannedUsers(): Promise<BannedUser[]>;

  // Admin action log methods
  logAdminAction(action: InsertAdminActionLog): Promise<AdminActionLog | null>;
  getAdminActions(adminId?: string, limit?: number, offset?: number): Promise<AdminActionLog[]>;

  // Admin-specific query methods
  getAllUsers(limit?: number, offset?: number, searchQuery?: string): Promise<User[]>;
  getAllPosts(limit?: number, offset?: number): Promise<PostWithAuthor[]>;
  getAllReports(status?: string, limit?: number, offset?: number): Promise<UserReportWithUsers[]>;
  getReportById(id: string): Promise<UserReportWithUsers | undefined>;
  updateReportStatus(reportId: string, status: string, reviewedBy: string, adminNotes?: string): Promise<void>;
  deletePost(postId: string, userId?: string): Promise<boolean>;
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
  recordDuelAnswer(answer: { duelId: string; userId: string; questionId: string; selectedAnswer: string; isCorrect: boolean; serverRevealedAt: Date; answeredAt: Date | null; pointsAwarded: number; }): Promise<DuelAnswer | null>;
  finalizeDuelAnswer(duelId: string, userId: string, questionId: string, patch: { selectedAnswer: string; isCorrect: boolean; answeredAt: Date; pointsAwarded: number }): Promise<DuelAnswer | undefined>;
  getDuelAnswers(duelId: string, userId: string): Promise<DuelAnswer[]>;
  getExpiredActiveDuels(now: Date): Promise<Duel[]>;
  pickDuelQuestionIds(categories: string[], count: number, excludeForUserId?: string, opts?: { strictCategory?: boolean }): Promise<string[]>;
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
  createFriendRequest(requesterId: string, addresseeId: string): Promise<Friendship>;
  acceptFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined>;
  declineFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined>;
  deleteFriendship(a: string, b: string): Promise<void>;
  listFriends(userId: string): Promise<User[]>;
  listIncomingRequestsPending(userId: string): Promise<User[]>;
  getFriendStatus(userId: string, otherId: string): Promise<'none' | 'pending_out' | 'pending_in' | 'friends'>;
  countFriends(userId: string): Promise<number>;
}

export class DatabaseStorage implements IStorage {
  // User methods
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user || undefined;
  }

  // Loads the session's user AND normalizes it: a lapsed Pro is reset to free on
  // load (a deliberate write in this read-path; the auth middleware already writes
  // lastActive every request, so this is consistent and only fires on expiry).
  async getUserBySessionToken(token: string): Promise<User | undefined> {
    const [session] = await db
      .select({ user: users })
      .from(anonymousSessions)
      .innerJoin(users, eq(anonymousSessions.userId, users.id))
      .where(and(
        eq(anonymousSessions.sessionToken, token),
        gt(anonymousSessions.expiresAt, new Date())
      ));
    const user = session?.user;
    if (!user) return undefined;
    // Lazy reset on session load: once a user has no Pro access (real Pro lapsed
    // AND the free-Pro window is closed), drop any Pro tier and any leftover ghost
    // (a free user may have enabled ghost during the free-Pro window).
    if (!hasProAccess(user) && (user.tier === "pro" || user.ghostMode)) {
      const [reset] = await db.update(users)
        .set({ tier: "free", proExpiresAt: null, ghostMode: false })
        .where(eq(users.id, user.id))
        .returning();
      return reset ?? user;
    }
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
    return user || undefined;
  }

  async revokePro(userId: string): Promise<User | undefined> {
    const [user] = await db.update(users)
      .set({ tier: "free", proExpiresAt: null, ghostMode: false })
      .where(eq(users.id, userId))
      .returning();
    return user || undefined;
  }

  async redeemPro(userId: string, plan: 'day'|'month'|'year', idempotencyKey: string): Promise<User | undefined> {
    const cost = PRO_PLAN_COST_CB[plan];
    const days = PRO_PLAN_DAYS[plan];
    return db.transaction(async (tx) => {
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
  }

  async setGhostMode(userId: string, enabled: boolean): Promise<User | undefined> {
    const [user] = await db.update(users)
      .set({ ghostMode: enabled })
      .where(eq(users.id, userId))
      .returning();
    return user || undefined;
  }

  async getAllUsersWithoutAvatars(): Promise<User[]> {
    return await db
      .select()
      .from(users)
      .where(isNull(users.avatarUrl));
  }

  async getUsersWithinRadius(lat: number | null, lng: number | null, radiusKm: number): Promise<UserWithInterests[]> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    // Check if this is a global request (no location provided)
    // Use explicit null/undefined checks to handle valid 0,0 coordinates at equator/prime meridian
    const isGlobalRequest = (lat === null || lat === undefined) && (lng === null || lng === undefined);

    // OPTIMIZED: Fetch users and their interests in a single query with LEFT JOIN
    // This eliminates the N+1 query problem (1 + N queries → 1 query)
    const activeUsersWithInterests = await db
      .select({
        user: users,
        interest: userInterests.interest
      })
      .from(users)
      .leftJoin(userInterests, eq(users.id, userInterests.userId))
      .where(
        and(
          eq(users.ghostMode, false),
          gt(users.lastActive, oneHourAgo),
          // For global requests, only show users WITHOUT any location (no GPS AND no city/country)
          // For local requests, only show users WITH location
          isGlobalRequest
            ? and(
                isNull(users.latitude),
                isNull(users.longitude),
                isNull(users.city),
                isNull(users.country)
              )
            : and(sql`${users.latitude} IS NOT NULL`, sql`${users.longitude} IS NOT NULL`)
        )
      );

    // Group results by user ID and aggregate interests
    const userMap = new Map<string, UserWithInterests>();

    for (const row of activeUsersWithInterests) {
      const user = row.user;
      const interest = row.interest;

      // Use explicit null/undefined checks to handle valid 0,0 coordinates
      const userHasCoords = (user.latitude !== null && user.latitude !== undefined &&
                             user.longitude !== null && user.longitude !== undefined);
      const requestHasCoords = (lat !== null && lat !== undefined &&
                                lng !== null && lng !== undefined);

      if (isGlobalRequest || userHasCoords) {
        // Calculate distance
        const distance = (!isGlobalRequest && userHasCoords && requestHasCoords)
          ? this.calculateDistance(snapCoord(lat!), snapCoord(lng!), snapCoord(user.latitude!), snapCoord(user.longitude!))
          : 0;

        // Only include users within radius
        if (isGlobalRequest || distance <= radiusKm) {
          if (!userMap.has(user.id)) {
            // First time seeing this user - create entry
            userMap.set(user.id, {
              ...user,
              interests: interest ? [interest] : [],
              distance: distance,
              matchPercentage: Math.floor(Math.random() * 50) + 50 // Mock match percentage
            });
          } else {
            // User already exists - add interest to their list
            if (interest) {
              userMap.get(user.id)!.interests.push(interest);
            }
          }
        }
      }
    }

    return Array.from(userMap.values());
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

  async getUsersByDistrict(district: string): Promise<UserWithInterests[]> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    
    // Get all active users from the specified district (regardless of GPS status)
    const districtUsers = await db
      .select({
        user: users,
        interest: userInterests.interest
      })
      .from(users)
      .leftJoin(userInterests, eq(users.id, userInterests.userId))
      .where(
        and(
          eq(users.ghostMode, false),
          eq(users.district, district),
          gt(users.lastActive, oneHourAgo)
        )
      );

    // Group results by user
    const userMap = new Map<string, UserWithInterests>();
    
    for (const row of districtUsers) {
      const user = row.user;
      const interest = row.interest;
      
      if (!userMap.has(user.id)) {
        userMap.set(user.id, {
          ...user,
          interests: [],
          distance: 0, // District-based matching doesn't use distance
          matchPercentage: 0 // Will be calculated later
        });
      }
      
      // Add interest if it exists
      if (interest) {
        userMap.get(user.id)!.interests!.push(interest);
      }
    }
    
    return Array.from(userMap.values());
  }

  async getUsersByCity(country: string, city: string): Promise<UserWithInterests[]> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    
    // Get all active users from the specified city (regardless of GPS status)
    const cityUsers = await db
      .select({
        user: users,
        interest: userInterests.interest
      })
      .from(users)
      .leftJoin(userInterests, eq(users.id, userInterests.userId))
      .where(
        and(
          eq(users.ghostMode, false),
          eq(users.country, country),
          eq(users.city, city),
          gt(users.lastActive, oneHourAgo)
        )
      );

    // Group results by user
    const userMap = new Map<string, UserWithInterests>();
    
    for (const row of cityUsers) {
      const user = row.user;
      const interest = row.interest;
      
      if (!userMap.has(user.id)) {
        userMap.set(user.id, {
          ...user,
          interests: [],
          distance: 0, // City-based matching doesn't use distance
          matchPercentage: 0 // Will be calculated later
        });
      }
      
      // Add interest if it exists
      if (interest) {
        userMap.get(user.id)!.interests!.push(interest);
      }
    }
    
    return Array.from(userMap.values());
  }

  async updateUserLastActive(id: string): Promise<void> {
    await db
      .update(users)
      .set({ lastActive: new Date() })
      .where(eq(users.id, id));
  }

  // Interest methods
  async getUserInterests(userId: string): Promise<string[]> {
    const interests = await db
      .select()
      .from(userInterests)
      .where(eq(userInterests.userId, userId));
    
    // Return unique interests only to prevent duplicates
    const uniqueInterests = Array.from(new Set(interests.map(i => i.interest)));
    return uniqueInterests;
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

    // Security: Handle race condition by inserting one at a time and catching duplicates
    for (const interest of uniqueInterests) {
      try {
        await db.insert(userInterests).values({
          id: randomUUID(),
          userId,
          interest
        });
      } catch (error: any) {
        // Ignore duplicate key errors (race condition), re-throw others
        if (!isUniqueViolation(error)) {
          throw error;
        }
        if (process.env.NODE_ENV === 'development') {
          console.log(`[STORAGE] Skipped duplicate interest: ${interest} for user ${userId}`);
        }
      }
    }

    if (process.env.NODE_ENV === 'development') {
      console.log('[STORAGE] setUserInterests - Successfully processed', uniqueInterests.length, 'interests');
    }
  }

  async updateUserInterests(userId: string, interests: string[]): Promise<void> {
    if (interests.length === 0) {
      // Only delete if there are existing interests to delete
      await db.delete(userInterests).where(eq(userInterests.userId, userId));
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
  }

  // Anonymous session methods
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
  }

  async deleteExpiredAnonymousSessions(): Promise<void> {
    await db.delete(anonymousSessions).where(lt(anonymousSessions.expiresAt, new Date()));
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await db.delete(anonymousSessions).where(eq(anonymousSessions.userId, userId));
  }

  // Post methods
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

  async getLocalPosts(lat?: number, lng?: number, radiusKm: number = 50, limit = 100, country?: string, city?: string): Promise<PostWithAuthor[]> {
    // Priority: city > GPS > global
    // If user has city: show BOTH GPS posts within radius AND posts from same city
    if (country && city) {
      // Get posts from users in the same city (regardless of GPS status)
      try {
        const cityPosts = await db
          .select({
            id: posts.id,
            content: posts.content,
            userId: posts.userId,
            latitude: posts.latitude,
            longitude: posts.longitude,
            city: posts.city,
            country: posts.country,
            createdAt: posts.createdAt,
            commentCount: posts.commentCount,
            likeCount: posts.likeCount,
            author: {
              id: users.id,
              username: users.username,
              email: users.email,
              firstName: users.firstName,
              lastName: users.lastName,
              profileImageUrl: users.profileImageUrl,
              avatarUrl: users.avatarUrl,
              replitAuthId: users.replitAuthId,
              ageRange: users.ageRange,
              gender: users.gender,
              bio: users.bio,
              latitude: users.latitude,
              longitude: users.longitude,
              district: users.district,
              country: users.country,
              city: users.city,
              isRegistered: users.isRegistered,
              lastActive: users.lastActive,
              createdAt: users.createdAt,
              updatedAt: users.updatedAt,
              averageRating: users.averageRating,
              ratingCount: users.ratingCount,
              tier: users.tier,
              proExpiresAt: users.proExpiresAt,
              ghostMode: users.ghostMode,
              beanBalance: users.beanBalance
            }
          })
          .from(posts)
          .innerJoin(users, eq(posts.userId, users.id))
          .where(
            and(
              eq(posts.country, country),
              eq(posts.city, city)
            )
          )
          .orderBy(desc(posts.createdAt))
          .limit(limit);

        if (process.env.NODE_ENV === 'development') {
          console.log(`[Storage] City-based query: Found ${cityPosts.length} posts`);
        }

        // If user also has GPS location, get GPS posts within radius
        if (lat !== undefined && lng !== undefined) {
          try {
            const gpsPosts = await db
              .select({
                id: posts.id,
                content: posts.content,
                userId: posts.userId,
                latitude: posts.latitude,
                longitude: posts.longitude,
                city: posts.city,
                country: posts.country,
                createdAt: posts.createdAt,
                commentCount: posts.commentCount,
                likeCount: posts.likeCount,
                author: {
                  id: users.id,
                  username: users.username,
                  email: users.email,
                  firstName: users.firstName,
                  lastName: users.lastName,
                  profileImageUrl: users.profileImageUrl,
                  avatarUrl: users.avatarUrl,
                  replitAuthId: users.replitAuthId,
                  ageRange: users.ageRange,
                  gender: users.gender,
                  bio: users.bio,
                  latitude: users.latitude,
                  longitude: users.longitude,
                  district: users.district,
                  country: users.country,
                  city: users.city,
                  isRegistered: users.isRegistered,
                  lastActive: users.lastActive,
                  createdAt: users.createdAt,
                  updatedAt: users.updatedAt,
                  averageRating: users.averageRating,
                  ratingCount: users.ratingCount,
                  tier: users.tier,
                  proExpiresAt: users.proExpiresAt,
                  ghostMode: users.ghostMode,
                  beanBalance: users.beanBalance
                }
              })
              .from(posts)
              .innerJoin(users, eq(posts.userId, users.id))
              .where(
                and(
                  sql`${posts.latitude} IS NOT NULL AND ${posts.longitude} IS NOT NULL`,
                  sql`ST_DWithin(
                    ST_Point(${posts.longitude}, ${posts.latitude})::geography,
                    ST_Point(${lng}, ${lat})::geography,
                    ${radiusKm * 1000}
                  )`
                )
              )
              .orderBy(desc(posts.createdAt))
              .limit(limit);

            if (process.env.NODE_ENV === 'development') {
              console.log(`[Storage] GPS-based query: Found ${gpsPosts.length} posts within ${radiusKm}km`);
            }

            // Combine both groups, removing duplicates by post ID
            const postMap = new Map<string, PostWithAuthor>();
            [...cityPosts, ...gpsPosts].forEach(post => postMap.set(post.id, post));
            const combinedPosts = Array.from(postMap.values());

            // Sort by creation date (newest first) and limit
            combinedPosts.sort((a, b) => {
              const aTime = a.createdAt?.getTime() ?? 0;
              const bTime = b.createdAt?.getTime() ?? 0;
              return bTime - aTime;
            });
            const result = combinedPosts.slice(0, limit);

            if (process.env.NODE_ENV === 'development') {
              console.log(`[Storage] Combined: ${result.length} total posts (${cityPosts.length} city + ${gpsPosts.length} GPS)`);
            }

            return result;
          } catch (gpsError: any) {
            // PostGIS error - fall back to city-only posts
            if (process.env.NODE_ENV === 'production') {
              console.error('PostGIS GPS query failed - falling back to city-only posts');
            } else {
              console.error('═══════════════════════════════════════════════════════');
              console.error('🚨 POSTGIS ERROR - GPS QUERY FAILED');
              console.error('═══════════════════════════════════════════════════════');
              console.error('Error:', gpsError.message);
              console.error('Code:', gpsError.code);
              console.error('Query type: GPS-based location query (coordinates available)');
              console.error('');
              console.error('⚠️  PostGIS extension may not be enabled in production database!');
              console.error('');
              console.error('To fix this, run the following SQL on your production database:');
              console.error('  CREATE EXTENSION IF NOT EXISTS postgis;');
              console.error('');
              console.error('Or use the migration file: db/migrations/enable_postgis.sql');
              console.error('═══════════════════════════════════════════════════════');
              console.error('Falling back to city-only posts...');
            }

            // Return city posts only as fallback
            return cityPosts;
          }
        } else {
          // User only has city, no GPS
          if (process.env.NODE_ENV === 'development') {
            console.log(`[Storage] City-only user: Returning ${cityPosts.length} posts`);
          }
          return cityPosts;
        }
      } catch (cityError: any) {
        // City query failed
        if (process.env.NODE_ENV === 'development') {
          console.error('[Storage ERROR] City-based query failed:', {
            error: cityError.message,
            code: cityError.code,
            hasCity: !!(city && country)
          });
        }
        throw cityError;
      }
    }

    // If no city but has GPS, use GPS-based filtering
    if (lat !== undefined && lng !== undefined) {
      try {
        const gpsPosts = await db
          .select({
            id: posts.id,
            content: posts.content,
            userId: posts.userId,
            latitude: posts.latitude,
            longitude: posts.longitude,
            city: posts.city,
            country: posts.country,
            createdAt: posts.createdAt,
            commentCount: posts.commentCount,
            likeCount: posts.likeCount,
            author: {
              id: users.id,
              username: users.username,
              email: users.email,
              firstName: users.firstName,
              lastName: users.lastName,
              profileImageUrl: users.profileImageUrl,
              avatarUrl: users.avatarUrl,
              replitAuthId: users.replitAuthId,
              ageRange: users.ageRange,
              gender: users.gender,
              bio: users.bio,
              latitude: users.latitude,
              longitude: users.longitude,
              district: users.district,
              country: users.country,
              city: users.city,
              isRegistered: users.isRegistered,
              lastActive: users.lastActive,
              createdAt: users.createdAt,
              updatedAt: users.updatedAt,
              averageRating: users.averageRating,
              ratingCount: users.ratingCount,
              tier: users.tier,
              proExpiresAt: users.proExpiresAt,
              ghostMode: users.ghostMode,
              beanBalance: users.beanBalance
            }
          })
          .from(posts)
          .innerJoin(users, eq(posts.userId, users.id))
          .where(
            and(
              sql`${posts.latitude} IS NOT NULL AND ${posts.longitude} IS NOT NULL`,
              sql`ST_DWithin(
                ST_Point(${posts.longitude}, ${posts.latitude})::geography,
                ST_Point(${lng}, ${lat})::geography,
                ${radiusKm * 1000}
              )`
            )
          )
          .orderBy(desc(posts.createdAt))
          .limit(limit);

        if (process.env.NODE_ENV === 'development') {
          console.log(`[Storage] GPS-only query: Found ${gpsPosts.length} posts within ${radiusKm}km`);
        }
        return gpsPosts;
      } catch (gpsError: any) {
        // PostGIS error - log and fall back to global posts
        if (process.env.NODE_ENV === 'production') {
          console.error('PostGIS GPS-only query failed - falling back to global posts');
        } else {
          console.error('═══════════════════════════════════════════════════════');
          console.error('🚨 POSTGIS ERROR - GPS-ONLY QUERY FAILED');
          console.error('═══════════════════════════════════════════════════════');
          console.error('Error:', gpsError.message);
          console.error('Code:', gpsError.code);
          console.error('Query type: GPS-only query with coordinates');
          console.error('');
          console.error('⚠️  PostGIS extension may not be enabled in production database!');
          console.error('');
          console.error('To fix this, run the following SQL on your production database:');
          console.error('  CREATE EXTENSION IF NOT EXISTS postgis;');
          console.error('');
          console.error('Or use the migration file: db/migrations/enable_postgis.sql');
          console.error('═══════════════════════════════════════════════════════');
          console.error('Falling back to global posts...');
        }

        // Fall back to global posts instead of failing completely
        return this.getGlobalPosts(limit, false);
      }
    }

    // If no location at all, fall back to global posts
    if (process.env.NODE_ENV === 'development') {
      console.log(`[Storage] No location data: Falling back to global posts`);
    }
    return this.getGlobalPosts(limit, false);
  }

  async getGlobalPosts(limit = 100, onlyPostsWithoutLocation = false): Promise<PostWithAuthor[]> {
    return await db
      .select({
        id: posts.id,
        content: posts.content,
        userId: posts.userId,
        latitude: posts.latitude,
        longitude: posts.longitude,
        city: posts.city,
        country: posts.country,
        createdAt: posts.createdAt,
        commentCount: posts.commentCount,
        likeCount: posts.likeCount,
        author: {
          id: users.id,
          username: users.username,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          profileImageUrl: users.profileImageUrl,
          avatarUrl: users.avatarUrl,
          replitAuthId: users.replitAuthId,
          ageRange: users.ageRange,
          gender: users.gender,
          bio: users.bio,
          latitude: users.latitude,
          longitude: users.longitude,
          district: users.district,
          country: users.country,
          city: users.city,
          isRegistered: users.isRegistered,
          lastActive: users.lastActive,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
          averageRating: users.averageRating,
          ratingCount: users.ratingCount,
          tier: users.tier,
          proExpiresAt: users.proExpiresAt,
          ghostMode: users.ghostMode,
          beanBalance: users.beanBalance
        }
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .where(
        // Only posts created while the author had no location at all (the
        // snapshot, not the author's live account — snapshot model).
        onlyPostsWithoutLocation
          ? and(
              isNull(posts.latitude),
              isNull(posts.longitude),
              isNull(posts.city),
              isNull(posts.country)
            )
          : sql`1=1`
      )
      .orderBy(desc(posts.createdAt))
      .limit(limit);
  }

  // Message methods
  async createMessage(messageData: InsertMessage): Promise<Message> {
    const [message] = await db
      .insert(messages)
      .values({
        ...messageData,
        id: randomUUID(),
        createdAt: new Date(),
        isRead: false
      })
      .returning();
    return message;
  }

  async getConversation(userId1: string, userId2: string): Promise<Message[]> {
    return await db
      .select()
      .from(messages)
      .where(
        sql`(${messages.senderId} = ${userId1} AND ${messages.receiverId} = ${userId2}) OR 
            (${messages.senderId} = ${userId2} AND ${messages.receiverId} = ${userId1})`
      )
      .orderBy(messages.createdAt);
  }

  async getConversations(userId: string): Promise<Conversation[]> {
    // Get users who have ignored me (not users I have ignored)
    const usersIgnoringMe = await this.getUsersIgnoringMe(userId);

    // Get favorite user IDs
    const favoriteUserIds = await this.getFavoriteUsers(userId);

    // Get all messages involving this user
    const userMessages = await db
      .select({
        message: messages,
        otherUser: users
      })
      .from(messages)
      .innerJoin(
        users,
        sql`${users.id} = CASE 
          WHEN ${messages.senderId} = ${userId} THEN ${messages.receiverId}
          ELSE ${messages.senderId}
        END`
      )
      .where(
        sql`${messages.senderId} = ${userId} OR ${messages.receiverId} = ${userId}`
      )
      .orderBy(desc(messages.createdAt));

    // Group by other user ID and get latest message
    const conversationMap = new Map<string, Conversation>();
    
    for (const row of userMessages) {
      const otherUserId = row.message.senderId === userId ? row.message.receiverId : row.message.senderId;
      
      // Skip conversations with users who have ignored me
      if (usersIgnoringMe.includes(otherUserId)) {
        continue;
      }
      
      if (!conversationMap.has(otherUserId)) {
        const unreadCount = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(messages)
          .where(
            and(
              eq(messages.senderId, otherUserId),
              eq(messages.receiverId, userId),
              eq(messages.isRead, false)
            )
          );

        conversationMap.set(otherUserId, {
          otherUser: row.otherUser,
          lastMessage: row.message,
          unreadCount: unreadCount[0]?.count || 0,
          distance: undefined,
          isFavorite: favoriteUserIds.includes(otherUserId)
        });
      }
    }

    return Array.from(conversationMap.values())
      .sort((a, b) => b.lastMessage.createdAt!.getTime() - a.lastMessage.createdAt!.getTime());
  }

  async markMessagesAsRead(senderId: string, receiverId: string): Promise<void> {
    await db
      .update(messages)
      .set({ isRead: true })
      .where(
        and(
          eq(messages.senderId, senderId),
          eq(messages.receiverId, receiverId)
        )
      );
  }

  async markMessageAsRead(messageId: string, receiverId: string): Promise<void> {
    await db
      .update(messages)
      .set({ isRead: true })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.receiverId, receiverId),
          eq(messages.isRead, false)
        )
      );
  }

  async getUnreadMessageCount(userId: string): Promise<number> {
    // Get users who have ignored me (not users I have ignored)
    const usersIgnoringMe = await this.getUsersIgnoringMe(userId);
    
    // Build where conditions
    const conditions = [
      eq(messages.receiverId, userId),
      eq(messages.isRead, false)
    ];
    
    // Exclude messages from users who have ignored me
    if (usersIgnoringMe.length > 0) {
      conditions.push(notInArray(messages.senderId, usersIgnoringMe));
    }
    
    const result = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(messages)
      .where(and(...conditions));
    
    return result[0]?.count || 0;
  }

  // Helper function to calculate distance between two points
  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Earth's radius in kilometers
    const dLat = this.toRadians(lat2 - lat1);
    const dLon = this.toRadians(lon2 - lon1);
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(this.toRadians(lat1)) * Math.cos(this.toRadians(lat2)) * 
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  }

  private toRadians(degrees: number): number {
    return degrees * (Math.PI/180);
  }

  // Ignore methods
  async ignoreUser(userId: string, ignoredUserId: string): Promise<void> {
    await db.insert(ignoredUsers).values({
      userId,
      ignoredUserId
    });
    // Invariant 1: an ignore breaks any existing friendship in either direction.
    await this.deleteFriendship(userId, ignoredUserId);
  }

  async unignoreUser(userId: string, ignoredUserId: string): Promise<void> {
    await db.delete(ignoredUsers).where(
      and(
        eq(ignoredUsers.userId, userId),
        eq(ignoredUsers.ignoredUserId, ignoredUserId)
      )
    );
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
    timestamp?: string,
    contextType: string = 'profile'
  ): Promise<UserReport> {
    const [report] = await db
      .insert(userReports)
      .values({
        id: randomUUID(),
        reporterId,
        reportedUserId,
        reasons,
        customReason,
        reportTimestamp: timestamp ? new Date(timestamp) : new Date(),
        contextType,
      })
      .returning();
    return report;
  }

  async captureReportEvidence(reportId: string, reporterId: string, reportedUserId: string, maxMessages: number = 20): Promise<number> {
    // Bounded query: count + a single ASC-ordered, offset-paginated SELECT — same
    // ordering as the prior full-fetch-then-slice approach (so tie-breaking among
    // messages sharing a millisecond createdAt stays consistent), just without
    // pulling the entire conversation into memory first.
    const pairFilter = or(
      and(eq(messages.senderId, reporterId), eq(messages.receiverId, reportedUserId)),
      and(eq(messages.senderId, reportedUserId), eq(messages.receiverId, reporterId)),
    );
    const [{ value: total }] = await db.select({ value: count() }).from(messages).where(pairFilter);
    const skip = Math.max(0, total - maxMessages);
    const recent = await db.select().from(messages)
      .where(pairFilter)
      .orderBy(messages.createdAt)
      .offset(skip)
      .limit(maxMessages);
    if (recent.length === 0) return 0;
    await db.insert(reportEvidence).values(
      recent.map((m) => ({
        id: randomUUID(),
        reportId,
        messageId: m.id,
        senderId: m.senderId,
        content: m.content, // audio messages store '[Voice Message]' here; audioData is never copied
        messageType: m.messageType,
        messageCreatedAt: m.createdAt ?? new Date(),
      })),
    );
    return recent.length;
  }

  async getReportEvidence(reportId: string): Promise<ReportEvidence[]> {
    return await db.select().from(reportEvidence)
      .where(eq(reportEvidence.reportId, reportId))
      .orderBy(reportEvidence.messageCreatedAt);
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
      OR (
        NOT EXISTS (SELECT 1 FROM user_reports WHERE user_reports.id = report_evidence.report_id)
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
    const [report] = await db
      .insert(postReports)
      .values({
        id: randomUUID(),
        reporterId,
        postId,
        reasons,
        customReason,
        reportTimestamp: new Date(),
        status: 'pending'
      })
      .returning();
    return report;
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
  async generateCsrfToken(userId: string): Promise<string> {
    // Generate cryptographically secure random token
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    
    // Atomic upsert: Replace existing token or create new one in single query
    // This prevents race conditions where concurrent requests could create duplicates
    await db
      .insert(csrfTokens)
      .values({
        id: randomUUID(),
        userId,
        token,
        expiresAt
      })
      .onConflictDoUpdate({
        target: csrfTokens.userId,
        set: {
          token,
          expiresAt,
          createdAt: new Date()
        }
      });
    
    return token;
  }

  async validateCsrfToken(userId: string, token: string): Promise<boolean> {
    // Fetch token by userId only (not by token value to prevent timing attacks)
    const [stored] = await db
      .select()
      .from(csrfTokens)
      .where(and(
        eq(csrfTokens.userId, userId),
        gt(csrfTokens.expiresAt, new Date())
      ));
    
    if (!stored) {
      return false;
    }
    
    // Use constant-time comparison to prevent timing attacks
    // This prevents attackers from guessing tokens character-by-character
    try {
      return timingSafeEqual(
        Buffer.from(stored.token),
        Buffer.from(token)
      );
    } catch {
      // Lengths don't match (timingSafeEqual throws if buffers have different lengths)
      return false;
    }
  }

  async cleanupExpiredCsrfTokens(): Promise<void> {
    await db.delete(csrfTokens).where(lt(csrfTokens.expiresAt, new Date()));
  }

  // Rate limiting methods (PostgreSQL-backed, replaces in-memory storage)
  // ATOMIC: Uses INSERT ... ON CONFLICT DO UPDATE to prevent race conditions
  async checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
    const now = new Date();
    const resetAt = new Date(now.getTime() + windowMs);
    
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
            WHEN ${rateLimits.resetAt} < ${now} THEN 1
            ELSE ${rateLimits.count} + 1
          END`,
          // If window expired, set new resetAt; otherwise keep existing
          resetAt: sql`CASE 
            WHEN ${rateLimits.resetAt} < ${now} THEN ${resetAt}
            ELSE ${rateLimits.resetAt}
          END`,
          updatedAt: now
        }
      })
      .returning();
    
    // Check limit AFTER atomic update
    return result.count <= limit;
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

  async getAdminSession(token: string): Promise<{ admin: Admin; session: AdminSession } | undefined> {
    const [result] = await db
      .select()
      .from(adminSessions)
      .innerJoin(admins, eq(adminSessions.adminId, admins.id))
      .where(
        and(
          eq(adminSessions.sessionToken, token),
          gt(adminSessions.expiresAt, new Date())
        )
      );

    if (!result) return undefined;

    return {
      admin: result.admins,
      session: result.admin_sessions,
    };
  }

  async deleteAdminSession(token: string): Promise<void> {
    await db.delete(adminSessions).where(eq(adminSessions.sessionToken, token));
  }

  async deleteAdminSessionsByAdminId(adminId: string): Promise<void> {
    await db.delete(adminSessions).where(eq(adminSessions.adminId, adminId));
  }

  async deleteExpiredAdminSessions(): Promise<void> {
    await db.delete(adminSessions).where(lt(adminSessions.expiresAt, new Date()));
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

  async banUserWithHistory(insertBan: InsertBannedUser, historyMeta: { reason: string; reportId?: string | null; createdBy: string }): Promise<BannedUser> {
    return await db.transaction(async (tx) => {
      const [ban] = await tx.insert(bannedUsers)
        .values({ ...insertBan, id: randomUUID(), bannedAt: new Date(), isActive: true })
        .returning();
      await tx.insert(moderationActions).values({
        id: randomUUID(), userId: insertBan.userId, action: "ban",
        reason: historyMeta.reason, source: "admin", reportId: historyMeta.reportId ?? null,
        expiresAt: null, createdBy: historyMeta.createdBy, createdAt: new Date(),
      });
      return ban;
    });
  }

  async unbanUser(userId: string): Promise<void> {
    await db
      .update(bannedUsers)
      .set({ isActive: false })
      .where(eq(bannedUsers.userId, userId));
  }

  async getActiveBan(userId: string): Promise<BannedUser | undefined> {
    const [ban] = await db
      .select()
      .from(bannedUsers)
      .where(
        and(
          eq(bannedUsers.userId, userId),
          eq(bannedUsers.isActive, true),
          or(
            isNull(bannedUsers.expiresAt),
            gt(bannedUsers.expiresAt, new Date())
          )
        )
      );
    return ban || undefined;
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
      console.error(`Admin audit write failed (action=${insertAction.action}, target=${insertAction.targetId}):`, error);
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
      };
    });
  }

  async getAllPosts(limit: number = 100, offset: number = 0): Promise<PostWithAuthor[]> {
    const results = await db
      .select({
        post: posts,
        author: users,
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

  async getAllReports(status?: string, limit: number = 100, offset: number = 0): Promise<UserReportWithUsers[]> {
    const query = db
      .select({
        report: userReports,
        reporter: users,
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

    let results;
    if (status) {
      results = await query
        .where(eq(userReports.status, status))
        .orderBy(desc(userReports.reportTimestamp))
        .limit(limit)
        .offset(offset);
    } else {
      results = await query
        .orderBy(desc(userReports.reportTimestamp))
        .limit(limit)
        .offset(offset);
    }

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
        reporter: users,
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
  async getAllPostReports(status?: string, limit: number = 100, offset: number = 0): Promise<PostReportWithDetails[]> {
    const query = db
      .select({
        report: postReports,
        reporter: users,
        post: posts,
        postAuthor: {
          id: sql`post_author.id`,
          username: sql`post_author.username`,
          avatarUrl: sql`post_author.avatar_url`,
          averageRating: sql`post_author.average_rating`,
          ratingCount: sql`post_author.rating_count`,
          createdAt: sql`post_author.created_at`,
        },
      })
      .from(postReports)
      .innerJoin(users, eq(postReports.reporterId, users.id))
      .innerJoin(posts, eq(postReports.postId, posts.id))
      .innerJoin(
        sql`users AS post_author`,
        sql`${posts.userId} = post_author.id`
      );

    let results;
    if (status) {
      results = await query
        .where(eq(postReports.status, status))
        .orderBy(desc(postReports.reportTimestamp))
        .limit(limit)
        .offset(offset);
    } else {
      results = await query
        .orderBy(desc(postReports.reportTimestamp))
        .limit(limit)
        .offset(offset);
    }

    return results.map((row: any) => ({
      ...row.report,
      reporter: row.reporter,
      post: {
        ...row.post,
        author: row.postAuthor,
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

  async getPostReportById(reportId: string): Promise<PostReportWithDetails | null> {
    const results = await db
      .select({
        report: postReports,
        reporter: users,
        post: posts,
        postAuthor: {
          id: sql`post_author.id`,
          username: sql`post_author.username`,
          email: sql`post_author.email`,
          firstName: sql`post_author.first_name`,
          lastName: sql`post_author.last_name`,
          profileImageUrl: sql`post_author.profile_image_url`,
          avatarUrl: sql`post_author.avatar_url`,
          replitAuthId: sql`post_author.replit_auth_id`,
          ageRange: sql`post_author.age_range`,
          gender: sql`post_author.gender`,
          bio: sql`post_author.bio`,
          latitude: sql`post_author.latitude`,
          longitude: sql`post_author.longitude`,
          district: sql`post_author.district`,
          country: sql`post_author.country`,
          city: sql`post_author.city`,
          isRegistered: sql`post_author.is_registered`,
          lastActive: sql`post_author.last_active`,
          createdAt: sql`post_author.created_at`,
          updatedAt: sql`post_author.updated_at`,
          averageRating: sql`post_author.average_rating`,
          ratingCount: sql`post_author.rating_count`,
          tier: sql`post_author.tier`,
          proExpiresAt: sql`post_author.pro_expires_at`,
          ghostMode: sql`post_author.ghost_mode`,
          beanBalance: sql`post_author.bean_balance`,
        },
      })
      .from(postReports)
      .innerJoin(users, eq(postReports.reporterId, users.id))
      .innerJoin(posts, eq(postReports.postId, posts.id))
      .innerJoin(
        sql`users AS post_author`,
        sql`${posts.userId} = post_author.id`
      )
      .where(eq(postReports.id, reportId))
      .limit(1);

    if (results.length === 0) {
      return null;
    }

    const result = results[0];
    return {
      ...result.report,
      reporter: result.reporter,
      post: {
        ...result.post,
        author: {
          id: result.postAuthor.id as string,
          username: result.postAuthor.username as string,
          email: result.postAuthor.email as string | null,
          firstName: result.postAuthor.firstName as string | null,
          lastName: result.postAuthor.lastName as string | null,
          profileImageUrl: result.postAuthor.profileImageUrl as string | null,
          avatarUrl: result.postAuthor.avatarUrl as string | null,
          replitAuthId: result.postAuthor.replitAuthId as string | null,
          ageRange: result.postAuthor.ageRange as string | null,
          gender: result.postAuthor.gender as string | null,
          bio: result.postAuthor.bio as string | null,
          latitude: result.postAuthor.latitude as number | null,
          longitude: result.postAuthor.longitude as number | null,
          district: result.postAuthor.district as string | null,
          country: result.postAuthor.country as string | null,
          city: result.postAuthor.city as string | null,
          isRegistered: result.postAuthor.isRegistered as boolean | null,
          lastActive: result.postAuthor.lastActive as Date | null,
          createdAt: result.postAuthor.createdAt as Date,
          updatedAt: result.postAuthor.updatedAt as Date | null,
          averageRating: result.postAuthor.averageRating as number | null,
          ratingCount: result.postAuthor.ratingCount as number | null,
          tier: result.postAuthor.tier as string,
          proExpiresAt: result.postAuthor.proExpiresAt as Date | null,
          ghostMode: result.postAuthor.ghostMode as boolean,
          beanBalance: result.postAuthor.beanBalance as number,
        },
      },
    };
  }

  async deletePost(postId: string, userId?: string): Promise<boolean> {
    let result;
    if (userId) {
      // User can only delete their own posts
      result = await db
        .delete(posts)
        .where(and(eq(posts.id, postId), eq(posts.userId, userId)))
        .returning();
    } else {
      // Admin can delete any post
      result = await db
        .delete(posts)
        .where(eq(posts.id, postId))
        .returning();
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
  async getLikedPostIds(userId: string, postIds: string[]): Promise<Set<string>> {
    // `inArray(col, [])` renders invalid SQL — an empty feed page short-circuits.
    if (postIds.length === 0) return new Set<string>();

    const rows = await db
      .select({ postId: postLikes.postId })
      .from(postLikes)
      .where(and(eq(postLikes.userId, userId), inArray(postLikes.postId, postIds)));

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
        author: users,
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
      
      await tx.delete(bannedUsers).where(
        or(eq(bannedUsers.userId, userId), eq(bannedUsers.bannedBy, userId))
      );
      
      await tx.delete(adminActionLogs).where(eq(adminActionLogs.adminId, userId));

      // Explicitly delete the crown-jewel identity/PII rows rather than relying
      // solely on ON DELETE CASCADE — a prod DB predating a migration can be
      // missing an FK, which would silently orphan this PII on erasure (GDPR
      // Art. 17). Belt-and-suspenders; each is user-scoped and idempotent. (audit B5)
      await tx.delete(userCredentials).where(eq(userCredentials.userId, userId)); // email + passwordHash
      await tx.delete(magicLinkTokens).where(eq(magicLinkTokens.userId, userId));

      // GDPR: also erase any invite_requests row tied to this account's linked
      // email, so a requester who later registered and deleted their account
      // doesn't leave their email behind in the invite queue forever.
      const [userRow] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
      if (userRow?.email) {
        await tx.delete(inviteRequests).where(eq(inviteRequests.email, userRow.email.toLowerCase()));
      }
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
  }

  async exportUserData(userId: string): Promise<Record<string, unknown>> {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const interests = await this.getUserInterests(userId);
    const userPosts = await db.select().from(posts).where(eq(posts.userId, userId));
    const userMessages = await db
      .select()
      .from(messages)
      .where(or(eq(messages.senderId, userId), eq(messages.receiverId, userId)));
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
            isRegistered: user.isRegistered,
            lastActive: user.lastActive,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            averageRating: user.averageRating,
            ratingCount: user.ratingCount,
          }
        : null,
      account: cred ? { email: cred.email, emailVerified: cred.emailVerified } : null, // no hash/tokens
      interests,
      posts: userPosts,
      comments: userComments,
      likesGiven,
      messages: userMessages,
      ratingsGiven,
      inviteRequest: inviteRequest ?? null,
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

  async getBotUser(botType: string): Promise<User | undefined> {
    const [botUserRecord] = await db
      .select()
      .from(botUsers)
      .innerJoin(users, eq(botUsers.userId, users.id))
      .where(and(
        eq(botUsers.botType, botType),
        eq(botUsers.isActive, true)
      ))
      .limit(1);

    return botUserRecord?.users;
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
  async getAllFaqEntries(): Promise<SupportFaqEntry[]> {
    return await db
      .select()
      .from(supportFaqEntries)
      .where(eq(supportFaqEntries.isActive, true))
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
    const searchTerm = query.toLowerCase().trim();

    // Get all active FAQs
    const allFaqs = await db
      .select()
      .from(supportFaqEntries)
      .where(eq(supportFaqEntries.isActive, true));

    // Score and filter FAQs based on keyword matches
    const scoredFaqs = allFaqs
      .map(faq => {
        let score = 0;
        const queryWords = searchTerm.split(/\s+/);

        // Check if any keyword matches query words
        for (const keyword of faq.keywords) {
          const keywordLower = keyword.toLowerCase();
          for (const word of queryWords) {
            if (keywordLower.includes(word) || word.includes(keywordLower)) {
              score += 10;
            }
          }
        }

        // Check question text
        const questionLower = faq.question.toLowerCase();
        for (const word of queryWords) {
          if (questionLower.includes(word)) {
            score += 5;
          }
        }

        // Check answer text (lower weight)
        const answerLower = faq.answer.toLowerCase();
        for (const word of queryWords) {
          if (answerLower.includes(word)) {
            score += 2;
          }
        }

        return { ...faq, score };
      })
      .filter(faq => faq.score > 0)
      .sort((a, b) => b.score - a.score);

    // Return top matches without score
    return scoredFaqs.map(({ score, ...faq }) => faq);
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
  async recordDuelAnswer(a: { duelId: string; userId: string; questionId: string; selectedAnswer: string; isCorrect: boolean; serverRevealedAt: Date; answeredAt: Date | null; pointsAwarded: number; }): Promise<DuelAnswer | null> {
    const [row] = await db.insert(duelAnswers)
      .values(a as any)
      .onConflictDoNothing({ target: [duelAnswers.duelId, duelAnswers.userId, duelAnswers.questionId] })
      .returning();
    return row || null;
  }

  async finalizeDuelAnswer(duelId: string, userId: string, questionId: string, patch: { selectedAnswer: string; isCorrect: boolean; answeredAt: Date; pointsAwarded: number }): Promise<DuelAnswer | undefined> {
    const [row] = await db.update(duelAnswers).set(patch)
      .where(and(
        eq(duelAnswers.duelId, duelId),
        eq(duelAnswers.userId, userId),
        eq(duelAnswers.questionId, questionId),
        isNull(duelAnswers.answeredAt),
      )).returning();
    return row || undefined;
  }

  async getDuelAnswers(duelId: string, userId: string): Promise<DuelAnswer[]> {
    return db.select().from(duelAnswers)
      .where(and(eq(duelAnswers.duelId, duelId), eq(duelAnswers.userId, userId)));
  }

  async getExpiredActiveDuels(now: Date): Promise<Duel[]> {
    return db.select().from(duels)
      .where(and(inArray(duels.status, ['pending', 'active', 'awaiting_opponent']), lt(duels.expiresAt, now)));
  }

  async pickDuelQuestionIds(categories: string[], count: number, excludeForUserId?: string, opts?: { strictCategory?: boolean }): Promise<string[]> {
    const cats = categories.length > 0 ? categories : undefined;
    const servable = and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, 'published'));
    const where = cats ? and(servable, inArray(triviaQuestions.interest, cats)) : servable;

    let rows: { id: string }[];
    if (excludeForUserId) {
      rows = await db.select({ id: triviaQuestions.id })
        .from(triviaQuestions)
        .leftJoin(userQuestionHistory, and(
          eq(userQuestionHistory.questionId, triviaQuestions.id),
          eq(userQuestionHistory.userId, excludeForUserId),
        ))
        .where(where)
        .orderBy(sql`${userQuestionHistory.lastSeenAt} ASC NULLS FIRST`, sql`random()`)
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
        // band on coalesced rating (default 1500 when no stats row yet)
        sql`COALESCE(${userGameStats.glickoRating}, 1500) > ${minRating}`,
        sql`COALESCE(${userGameStats.glickoRating}, 1500) < ${maxRating}`,
      ))
      .orderBy(desc(users.lastActive))
      .limit(limit);
    return rows;
  }

  async recordQuestionSeen(userId: string, questionId: string): Promise<void> {
    await db.insert(userQuestionHistory)
      .values({ userId, questionId, timesSeen: 1, lastSeenAt: new Date() })
      .onConflictDoUpdate({
        target: [userQuestionHistory.userId, userQuestionHistory.questionId],
        set: { timesSeen: sql`${userQuestionHistory.timesSeen} + 1`, lastSeenAt: new Date() },
      });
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
    ));
    return row || undefined;
  }

  async getDirectedFriendship(requesterId: string, addresseeId: string): Promise<Friendship | undefined> {
    const [row] = await db.select().from(friendships)
      .where(and(eq(friendships.requesterId, requesterId), eq(friendships.addresseeId, addresseeId)));
    return row || undefined;
  }

  async createFriendRequest(requesterId: string, addresseeId: string): Promise<Friendship> {
    const [row] = await db.insert(friendships)
      .values({ requesterId, addresseeId, status: "pending" }).returning();
    return row;
  }

  // Status-guarded claim: only the addressee transitions a pending row to accepted.
  async acceptFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined> {
    const [row] = await db.update(friendships)
      .set({ status: "accepted", respondedAt: new Date() })
      .where(and(eq(friendships.id, id), eq(friendships.addresseeId, addresseeId), eq(friendships.status, "pending")))
      .returning();
    return row || undefined;
  }

  async declineFriendRequest(id: string, addresseeId: string): Promise<Friendship | undefined> {
    const [row] = await db.update(friendships)
      .set({ status: "declined", respondedAt: new Date() })
      .where(and(eq(friendships.id, id), eq(friendships.addresseeId, addresseeId), eq(friendships.status, "pending")))
      .returning();
    return row || undefined;
  }

  async deleteFriendship(a: string, b: string): Promise<void> {
    await db.delete(friendships).where(or(
      and(eq(friendships.requesterId, a), eq(friendships.addresseeId, b)),
      and(eq(friendships.requesterId, b), eq(friendships.addresseeId, a)),
    ));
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
  async getFriendStatus(userId: string, otherId: string): Promise<'none' | 'pending_out' | 'pending_in' | 'friends'> {
    const out = await this.getDirectedFriendship(userId, otherId);
    const inc = await this.getDirectedFriendship(otherId, userId);
    if (out?.status === "accepted" || inc?.status === "accepted") return "friends";
    if (out?.status === "pending") return "pending_out";
    if (inc?.status === "pending") return "pending_in";
    return "none";
  }

  async countFriends(userId: string): Promise<number> {
    const [row] = await db.select({ c: count() }).from(friendships)
      .where(and(eq(friendships.status, "accepted"),
        or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId))));
    return Number(row?.c ?? 0);
  }
}

export const storage = new DatabaseStorage();