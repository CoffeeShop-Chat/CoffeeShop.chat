import { registerBanAppeals, bannedResponse } from "./banAppeals";
import { GpsConsistency } from "./gpsConsistency";
import { CityCapacity, cityKey } from "./cityCapacity";
import { registerCitySettings } from "./citySettings";
import type { Express, Response, RequestHandler } from "express";
import { getAgeCheck, startAgeCheck, refreshAgeCheck, expireAgeSessions } from "./ageVerification";
import { DISCOVERY_MIN_PEOPLE, kmBetween, loadAround, stepOf, widen } from "./aroundDiscovery";
import { FIRST_PAGE_PEOPLE, dailySeed, isNewcomer, mixFirstPage, orderPeople } from "./discoveryOrder";
import { visibleLastActive } from "./lastActive";
import { bandDistance, distanceBand } from "./locationPrivacy";
import { contactPaused, getSessionAccess, hasSafetyHold, heldResponse, checkBeforePublish } from "./safetyReview";
import { assessAge, requiresHold } from "./ageAssessment";
import { normalizeForScan, type FlagCategory } from "./contentFlagger";
import type { FlaggedKind } from "./contentFlagReports";
import { dmRefusal, getDmPrivacy, setDmPrivacy, recipientMessages, dismissPrompt } from "./chatSafety";
import { resolveReplyTarget, withReplyPreviews } from "./messageReplies";
import { requestAlertCheck } from "./moderationAlerts";
import { unlessPaused } from "./incident";
import { sessionCache } from "./sessionCache";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { startBrowserHeartbeat, watchSocket } from "./socketLiveness";
import { appDevice, LiveConnections } from "./liveConnections";
import { storage, locationVersion, PostUnavailableError, type ProfileSummary } from "./storage";
import { db } from "./db";
import { monitorCapacity } from "./capacityMetrics";
import { holdNotifier } from "./holdAlerts";
import { SlowWatch } from "./slowHold";
import { startReviewHold } from "./reviewHold";
import { Admission, admissionLimit, pauseEnabled } from "./admission";
import { isUniqueViolation, describeDbError } from "./pgErrors";
import { eq, sql } from "drizzle-orm";
import { userCredentials, users, ruleUsesCode } from "@shared/schema";
import { hashWebSocketIp, hashIpAddress as hashIpShared } from "./ipPseudonymization";
import { TriviaGameEngine } from "./triviaGameEngine";
import { midGameCommand, parseSupportCommand } from './botCommands';
import { isLateAnswerToExpiredRound, expiredRoundReply } from "./triviaBotSession";
import { setAppActive, wantsPush } from "./pushPresence";
import { runtimeOrigins } from "./app";
import {
  insertUserSchema,
  insertPostSchema,
  insertMessageSchema,
  insertUserRatingSchema,
  INTERESTS,
  AGE_RANGES,
  GENDERS,
  BANGLADESH_DISTRICTS,
  CITY_COORDINATES,
  ghostModeSchema,
  redeemProSchema,
  REPORT_CONTEXT_TYPES,
  requestInviteSchema,
  type Message,
  type User
} from "@shared/schema";
import { generateAvatarFromUser } from "@shared/avatarUtils";
import { z } from "zod";
import { randomUUID, randomInt } from "crypto";
import { scoreAndRankMatches, interestMatchFor } from "./matchService";
import { cardDistanceKm, uniqueInterests } from "./personCard";
import { queueContentFlag, queueMessageFlag } from "./contentFlagReports";
import {
  isNewAccount,
  containsLink,
  isLocationChange,
  maxNewContactsPerDay,
  newAccountMaxNewContactsPerDay,
  LINK_CHAT_REPLIES,
  LINKS_CHAT_TOO_NEW_MESSAGE,
  chatOldEnoughForLinks,
  linkRefusal,
  NEW_ACCOUNT_POSTS_PER_15_MIN,
  LOCATION_CHANGES_PER_HOUR,
} from "./newAccount";
import { messageFingerprints, repeatMessageMaxPeople, shortTextFingerprint } from "./repeatMessages";
import {
  apiLimiter,
  signupStatusLimiter,
  landingLimiter,
  loginBurstLimiter,
  verificationBurstLimiter,
  resetBurstLimiter,
  createUserLimiter,
  signupClientLimiter,
  messageLimiter,
  postLimiter,
  commentLimiter,
  likeLimiter,
  feedPageSize,
  reportLimiter,
  friendRequestLimiter,
  ratingLimiter,
  userResetLimit,
  linkEmailLimiter,
  userMagicLinkLimit,
  userLoginLimit,
  inviteValidateLimiter,
  inviteRequestLimiter,
  joinCheckLimiter,
  validateCoordinates,
  sanitizeUsername,
  validateUsername,
  sanitizeText,
  validateTextLength,
  checkWebSocketRateLimit,
  csrfProtection,
  sessionCredential,
  checkIfBanned,
} from "./security";
import { isCodeValid, normalizeCode, claimInviteCode } from "./inviteCodes";
import { getJoinPolicy, evaluateJoin, isNearby, toPublicJoinPolicy, JOIN_DENIAL_MESSAGES } from "./joinPolicy";
import { refuseHumanCheck, registerTurnstileRoutes, verifyHumanCheck } from './turnstile';
import { createInviteRequest } from "./inviteRequests";
import { logSecurityEvent, SecurityEvent, safeDbError } from "./logger";
import { requireAccess } from "./adminAuth";
import { registerAdminRoutes } from "./adminRoutes";
import { hashPassword, verifyPassword, validatePasswordStrength, validateEmail, DUMMY_PASSWORD_HASH } from "./passwordUtils";
import { sendVerificationEmail, sendMagicLinkEmail, sendPasswordResetEmail, sendWelcomeEmail } from "./emailService";
import { randomBytes } from "crypto";
import { registerDuelRoutes } from "./duelRoutes";
import { registerBadgeRoutes } from "./badgeRoutes";
import { registerWellKnownRoutes } from "./wellKnown";
import { getServerIdentity, registerServerInfoRoutes } from "./serverInfo";
import { countSupportQuestion } from "./supportCounts";
import { wantsBengali } from "./supportSearch";
import { outwaitTheProxy } from "./httpTimeouts";
import { getBadgesForUsers, NO_BADGES } from "./badges";
import { expireStaleDuels } from "./duelEngine";
import { handleDuelWsMessage } from "./duelWebSocket";
import { isPro, effectiveSelfEntitlement, hasProAccess, hasVoiceAccess } from "./entitlements";
import { InsufficientBeansError } from "./beanLedger";
import { handleVoiceNoteWsMessage, resolveOffer, type VoiceNoteDeps } from "./voiceNoteWebSocket";
import { parseIceServers } from "./voiceNoteIce";
import { checkSignupForEvasion, expireSignupMarkers } from "./banEvasion";
import { initModerationNotices, sendModerationNotice } from "./moderationNotices";
import { VOICE_NOTE_WS } from "@shared/voiceNote";

// Everyone's open live connections, one for each of their devices and tabs.
const live = new LiveConnections();

// The live WebSocket server, so a graceful shutdown can close its sockets.
// An open upgraded socket keeps httpServer.close() waiting, which used to make
// every restart sit out the full 10 s force-exit timer.
let activeWss: WebSocketServer | null = null;

export function closeAllWebSockets(): number {
  if (!activeWss) return 0;
  let closed = 0;
  activeWss.clients.forEach((client) => {
    // 1001 "going away": clients treat it as a normal reconnect, not an error.
    try { client.close(1001, 'Server restarting'); closed++; } catch { /* already gone */ }
  });
  return closed;
}

/** To every device this person has open. False when there is none. */
export function sendToUser(userId: string, payload: unknown): boolean {
  return live.send(userId, payload);
}
export function isUserOnline(userId: string): boolean {
  return live.open(userId).length > 0;
}

/**
 * `readerId` has just read `senderId`'s messages. The sender's open chat shows
 * it at once, and the reader's other devices lose the unread dot. Sent only when
 * something was newly read. (The app ignores `conversationRead` up to build 13.)
 */
function notifyRead(senderId: string, readerId: string): void {
  live.send(senderId, { type: 'messagesRead', readerId });
  live.send(readerId, { type: 'conversationRead', userId: senderId });
}

/**
 * Shows a message on the sender's other devices, as a `newMessage` whose sender
 * is the person themselves: the apps already installed put that into the chat
 * and show no banner for it.
 */
function showOnOwnDevices(sender: User, message: Message, origin: { except?: WebSocket; exceptDevice?: string }): void {
  live.send(sender.id, { type: 'newMessage', message: { ...message, sender: sanitizeUserData(sender) } }, origin);
}

/** Should a new message for this user also go out as a push? See pushPresence.ts. */
export function receiverWantsPush(userId: string): boolean {
  return wantsPush(live.open(userId), WebSocket.OPEN);
}

/** Force-close a user's live connections (used on ban — spec §4.2). */
export function disconnectUser(userId: string): void {
  live.close(userId, 1008, 'Account banned');
}

/**
 * The sign-ins behind these connections are gone, so they must not go on
 * receiving messages: a live connection is checked only when it opens.
 */
export function endLiveSessions(userId: string, which: { session?: string; exceptSession?: string } = {}): void {
  live.close(userId, 1008, 'Session ended', which);
}

/** `origin` is the connection that caused the hold; it may not be admitted yet. */
export function closeForReview(userId: string, origin?: WebSocket, clientId?: string, receiverId?: string) {
  for (const ws of new Set([...live.open(userId), ...(origin ? [origin] : [])])) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    ws.send(JSON.stringify({ type:"error", ...heldResponse, ...(ws === origin && { clientId, receiverId }) }));
    ws.close(1008, "Safety review");
  }
  live.close(userId, 1008, "Safety review");
}

/** Which app or tab a live connection belongs to: see liveConnections.ts. */
function deviceOf(query: URLSearchParams, session: string): string | undefined {
  if (query.has('token')) return appDevice(session);
  const tab = query.get('tab');
  return tab && /^[\w-]{8,64}$/.test(tab) ? `tab:${tab}` : undefined;
}

/** The sign-in token of a request, as authenticateSession reads it. */
const sessionTokenOf = (req: any): string => req.cookies?.sessionToken ?? req.headers.authorization?.replace('Bearer ', '') ?? '';

async function refuseUnsafeText(res: Response, userId: string, kind: FlaggedKind, text: string, receiverId?: string) {
  const refusal = await checkBeforePublish(userId, kind, text, receiverId);
  if (!refusal) return false;
  if (refusal.code === "SAFETY_REVIEW") closeForReview(userId);
  res.status(refusal.code === "SAFETY_REVIEW" ? 403 : 503).json(refusal);
  return true;
}

const CONVERSATION_LIMIT_MESSAGE = "You're sending messages too quickly to this person. Please slow down.";

/** Shown for every refused sign-up that must not say why (e.g. a network ban). */
const SIGNUP_REFUSED_MESSAGE = "We can't create an account right now. Please try again later.";

const REPEATED_MESSAGE = "You've already sent this message to several people. Please write something different.";
const OUTREACH_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Limits on writing to people who have not written back:
 *  - no links from an account without a confirmed email or in its first day,
 *    nor in a chat before LINK_CHAT_MINUTES and LINK_CHAT_REPLIES replies, nor
 *    ever to a known dangerous site;
 *  - the same text, link, number or handle to at most REPEAT_MESSAGE_MAX_PEOPLE
 *    of them a day (server/repeatMessages.ts), and moderators get a flag. A
 *    short text without any of these is delivered, and only flagged;
 *  - at most NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY (first day) or
 *    MAX_NEW_CONTACTS_PER_DAY (later) new conversations a day.
 * Accepted friends and anyone who ever wrote to the sender are exempt from the
 * last two, but not from the link rules. The counts live in `rate_limits`, not in the messages themselves:
 * a sender can delete a conversation, which used to hand back the allowance.
 * Returns the refusal, or the categories to flag the message with once it is
 * saved. Callers run it last, after the bot branch, because it uses up the
 * allowance.
 */
async function checkOutreach(
  sender: User,
  receiverId: string,
  content: string | null | undefined,
): Promise<{ refusal?: { status: number; message: string }; categories?: FlagCategory[] }> {
  const refuse = (status: number, message: string) => ({ refusal: { status, message } });
  const isNew = isNewAccount(sender);
  // In ANY message, not only the first to a stranger: that let an account say
  // "hi" and then send an off-platform link (founder decisions 2026-12-22 and
  // 2027-01-01).
  const noLink = linkRefusal(sender, content);
  if (noLink) return refuse(400, noLink);
  if (containsLink(content) && !(
    chatOldEnoughForLinks(await storage.chattingSince(sender.id, receiverId))
    && await storage.hasSentAtLeast(receiverId, sender.id, LINK_CHAT_REPLIES)
  )) {
    return refuse(400, LINKS_CHAT_TOO_NEW_MESSAGE);
  }
  if (await storage.hasEverMessaged(receiverId, sender.id)) return {};
  if ((await storage.getFriendshipBetween(sender.id, receiverId))?.status === "accepted") return {};

  if (content && await isRepeatedToMany(sender.id, receiverId, content)) {
    return refuse(429, REPEATED_MESSAGE);
  }

  if (!await storage.hasEverMessaged(sender.id, receiverId)) {
    const max = isNew ? newAccountMaxNewContactsPerDay() : maxNewContactsPerDay();
    if (!await storage.checkRateLimit(`newcontact:${sender.id}`, max, OUTREACH_WINDOW_MS)) {
      return refuse(429, `${isNew ? "New accounts" : "You"} can start up to ${max} new conversations a day. You can still reply to anyone who writes to you.`);
    }
  }
  if (content && await isShortRepeat(sender.id, receiverId, content)) return { categories: ["repeated_message"] };
  return {};
}

/** One `repeated_message` flag a day per sender, whichever rule finds it. */
const mayFlagRepeat = (senderId: string) => storage.checkRateLimit(`repeatflag:${senderId}`, 1, OUTREACH_WINDOW_MS);

/** Counts a short text; true once it has gone to too many people and is to be flagged. */
async function isShortRepeat(senderId: string, receiverId: string, content: string): Promise<boolean> {
  const print = shortTextFingerprint(content);
  if (!print) return false;
  const sent = await storage.recentTextsTo(senderId, receiverId, new Date(Date.now() - OUTREACH_WINDOW_MS));
  if (sent.some((text) => shortTextFingerprint(text) === print)) return false;
  return !await storage.checkRateLimit(`repeat:${senderId}:${print}`, repeatMessageMaxPeople(), OUTREACH_WINDOW_MS)
    && await mayFlagRepeat(senderId);
}

/** Counts this text for the sender; true when it has already gone to too many people. */
async function isRepeatedToMany(senderId: string, receiverId: string, content: string): Promise<boolean> {
  const prints = messageFingerprints(content);
  if (prints.length === 0) return false;
  // Repeating yourself to the same person is one person, not several.
  const already = new Set(
    (await storage.recentTextsTo(senderId, receiverId, new Date(Date.now() - OUTREACH_WINDOW_MS))).flatMap(messageFingerprints),
  );
  const max = repeatMessageMaxPeople();
  let repeated = false;
  for (const print of prints) {
    if (already.has(print)) continue;
    if (await storage.checkRateLimit(`repeat:${senderId}:${print}`, max, OUTREACH_WINDOW_MS)) continue;
    repeated = true;
  }
  // One flag a day per sender: the refused text itself was never saved.
  if (repeated && await mayFlagRepeat(senderId)) {
    queueContentFlag({ userId: senderId, kind: "text", itemId: randomUUID(), text: sanitizeText(content, 5000), categories: ["repeated_message"] });
  }
  return repeated;
}

const LOCATION_LIMIT_MESSAGE = `You can change your location ${LOCATION_CHANGES_PER_HOUR} times per hour.`;

function rateLimitResponse(res: Response, code: string, message: string, resetAt: Date) {
  const seconds = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));
  const minutes = Math.ceil(seconds / 60);
  return res.set("Retry-After", String(seconds)).status(429).json({
    code, resetAt, message: `${message} Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  });
}

/**
 * At most LOCATION_CHANGES_PER_HOUR real location changes an hour per account,
 * across every route that sets coordinates, so one account cannot sweep
 * discovery around the world. Only real changes count (server/newAccount.ts
 * isLocationChange): re-sending the same place or GPS jitter is free.
 * Returns the next available time when the change must be refused.
 */
async function locationRetryAt(
  user: User,
  next: { latitude: number | null | undefined; longitude: number | null | undefined },
): Promise<Date | null> {
  if (!isLocationChange({ latitude: user.latitude, longitude: user.longitude }, next)) return null;
  return storage.consumeLimit(`location:${user.id}`, LOCATION_CHANGES_PER_HOUR, 60 * 60 * 1000);
}

/** Shown when a restricted account tries to post, comment or send a friend request. */
export const RESTRICTED_MESSAGE = "Your account is restricted right now. You can still reply to people who messaged you.";

/**
 * Per-recipient cap shared by the WebSocket and HTTP message paths: 15 a
 * minute to any one person, well above normal chat (audit B4).
 */
async function withinConversationLimit(senderId: string, receiverId: string): Promise<boolean> {
  return storage.checkRateLimit(`convo:${senderId}:${receiverId}`, 15, 60 * 1000);
}

/**
 * Moderation restriction (spec §4.2): a restricted user may only DM users who
 * have previously messaged them — kills spam/grooming reach without silencing
 * existing conversations. Bots are unaffected (bot branch runs before this).
 */
async function canSendUnderRestriction(senderId: string, receiverId: string): Promise<boolean> {
  const restriction = await storage.getActiveRestriction(senderId);
  if (!restriction) return true;
  return await storage.hasEverMessaged(receiverId, senderId);
}

// Voice-note signaling/marker deps (no audio flows through the server).
const voiceNoteDeps: VoiceNoteDeps = {
  send: sendToUser,
  isOnline: isUserOnline,
  isIgnored: async (subjectId, targetId) =>
    !!(await dmRefusal(targetId, subjectId)) || !(await canSendUnderRestriction(targetId, subjectId)),
  createMarker: (m) => storage.createMessage(m as any),
  getSender: async (id) => {
    const u = await storage.getUser(id);
    return { id, username: u?.username ?? "Unknown" };
  },
  hasVoiceAccess: (userId: string) => hasVoiceAccess({ id: userId }),
};

// Username generation (using crypto.randomInt for better randomness)
function generateUsername(): string {
  const adjectives = [
    "Cool", "Swift", "Brave", "Wise", "Calm", "Bold", "Quick", "Bright",
    "Smart", "Kind", "Wild", "Free", "Pure", "Strong", "Sharp", "Fast"
  ];
  const nouns = [
    "Penguin", "Fox", "Eagle", "Wolf", "Tiger", "Dragon", "Phoenix", "Falcon",
    "Rabbit", "Dolphin", "Hawk", "Panther", "Lion", "Bear", "Owl", "Shark"
  ];

  const adjective = adjectives[randomInt(0, adjectives.length)];
  const noun = nouns[randomInt(0, nouns.length)];
  const number = randomInt(0, 100);

  const base = `${adjective}${noun}${number}`;
  // Ensure username is max 15 characters
  return base.substring(0, 15);
}

// Round coordinates to 0.001° precision (~111 meters) for privacy
function roundCoordinate(coord: number): number {
  return Math.round(coord * 1000) / 1000;
}

// Sanitize user data - remove sensitive fields before sending to client
// Used for OTHER users' data (e.g., in active users list, chat participants)
function sanitizeUserData(user: ProfileSummary): Partial<User> & { isPro: boolean } {
  return {
    id: user.id,
    username: user.username,
    avatarUrl: user.avatarUrl,
    ageRange: user.ageRange,
    gender: user.gender,
    bio: user.bio,
    city: user.city,
    country: user.country,
    lastActive: visibleLastActive(user),
    createdAt: user.createdAt,
    averageRating: user.averageRating,
    ratingCount: user.ratingCount,
    isPro: isPro(user),
    // Do NOT include: tier, proExpiresAt, ghostMode (private billing/state)
    // Do NOT include: email, replitAuthId, firstName, lastName, profileImageUrl, latitude, longitude
  };
}

// `posts.id` is a uuid column; anything else can't name a post.
const POST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Session lifetime for the `sessionToken` cookie AND the anonymous_sessions row.
// Founder decision (2026-07-16): 30 days, so returning registered users don't get
// bounced back through the closed-beta invite gate every couple of hours. The DB
// `expiresAt` and the cookie `maxAge` MUST always be derived from this one constant
// so they can never drift apart. Override with SESSION_TTL_DAYS (falls back to 30
// when unset or unparseable).
const _sessionTtlDays = Number(process.env.SESSION_TTL_DAYS);
const SESSION_TTL_DAYS = Number.isFinite(_sessionTtlDays) && _sessionTtlDays > 0 ? _sessionTtlDays : 30;
const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

// Every user hidden from `viewerId` by an ignore, in EITHER direction: the users
// who ignored the viewer plus the users the viewer ignored. Ignoring is mutual
// invisibility, so both sides go into one set.
//
// This set is the single gate for every read path that surfaces user-authored
// content (discovery, feeds, post details, comments). Content authored by a
// hidden user must 404 — never 403, which would confirm it exists.
async function getHiddenUserIds(viewerId: string): Promise<Set<string>> {
  return storage.getHiddenUserIds(viewerId);
}

// Sanitize a post before sending it to a client. The `posts` table carries its
// own location snapshot (latitude/longitude/city/country, copied from the author
// at creation for feed routing) — a second location channel next to the author
// object. Strip all of it: clients render only the server-computed `distance`
// and the author's public city-level fields.
function sanitizePostData(post: any): any {
  const sanitized = { ...post };
  delete sanitized.latitude;
  delete sanitized.longitude;
  delete sanitized.city;
  delete sanitized.country;
  if (sanitized.author) {
    sanitized.author = sanitizeUserData(sanitized.author);
  }
  return sanitized;
}

// Attach the like state to a post on its way out. `likeCount` is the public,
// denormalised counter; `likedByMe` is per-caller and comes from ONE batched
// `getLikedPostIds` call per page (never one query per post). Liker identities
// are deliberately never sent — the count alone is what the heart implies.
function withLikeState(post: any, likedPostIds: Set<string>): any {
  return sanitizePostData({
    ...post,
    likeCount: post.likeCount ?? 0,
    likedByMe: likedPostIds.has(post.id),
  });
}

// Sanitize current user's own data - includes rounded coordinates for location-based features
// Used for authenticated user's OWN data (e.g., /api/users/me, /api/users/anonymous response)
function sanitizeCurrentUser(user: User): Partial<User> & { hasLocation?: boolean; isPro: boolean; locationVersion: string; newAccountPostLimit?: number } {
  const eff = effectiveSelfEntitlement(user);
  return {
    locationVersion: locationVersion(user),
    newAccountPostLimit: isNewAccount(user) ? NEW_ACCOUNT_POSTS_PER_15_MIN : undefined,
    id: user.id,
    username: user.username,
    avatarUrl: user.avatarUrl,
    ageRange: user.ageRange,
    gender: user.gender,
    bio: user.bio,
    city: user.city,
    country: user.country,
    // Include rounded coordinates for authenticated user (already privacy-protected at 0.001° = ~111m)
    latitude: user.latitude,
    longitude: user.longitude,
    lastActive: user.lastActive,
    createdAt: user.createdAt,
    averageRating: user.averageRating,
    ratingCount: user.ratingCount,
    tier: eff.tier,
    proExpiresAt: eff.proExpiresAt,
    ghostMode: user.ghostMode,
    isPro: eff.isPro,
    beanBalance: user.beanBalance,
    isRegistered: !!user.isRegistered,
    // Computed field for convenience
    hasLocation: (user.latitude !== null && user.latitude !== undefined && user.longitude !== null && user.longitude !== undefined) ||
                 (user.city !== null && user.country !== null),
    // Do NOT include: email, replitAuthId, firstName, lastName, profileImageUrl
  };
}

// Hash IP address for privacy-preserving duplicate detection — delegates to keyed HMAC util
async function hashIpAddress(ipAddress: string): Promise<string> {
  return hashIpShared(ipAddress) ?? '';
}

export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);
  // Keep idle connections longer than the proxy in front reuses them for, or a
  // request it sends on one the app has just closed is lost (a 502 on a POST).
  outwaitTheProxy(httpServer);
  
  const admission = new Admission(admissionLimit(), live.people);
  // Automatic pauses close signups through the same gate as the limit, so the
  // gate must exist whenever either of them can act.
  const pauseSlow = pauseEnabled(process.env.SIGNUP_PAUSE_SLOW);
  const pauseReview = pauseEnabled(process.env.SIGNUP_PAUSE_REVIEW);
  const gated = admission.limit > 0 || pauseSlow || pauseReview;
  app.locals.admission = admission;
  const notifyHold = holdNotifier();
  const visits = new CityCapacity(live.people);
  const gps = new GpsConsistency();
  await registerCitySettings(app, visits);
  function cityDenied(res: Response, reason: 'busy' | 'full') {
    const full = reason === 'full';
    return res.status(full ? 429 : 409).set('Retry-After', full ? '60' : '1').json({
      code: full ? 'CITY_FULL' : 'LOCATION_CHANGING',
      message: full ? 'This city is full. Try again later, select another city or choose Anywhere.'
        : 'Your location is changing. Try again shortly.',
    });
  }
  async function saveLocation(res: Response, finish: ((id?: string) => void) | undefined, id: string,
    changes: Parameters<typeof storage.updateUser>[1]) {
    try {
      if (finish) {
        // The city reservation serializes location writes. Re-read the profile
        // inside that reservation instead of comparing with a stale session.
        const current = await storage.getUser(id);
        if (!current) return undefined;
        const retry = gps.retrySeconds(id, current, changes);
        if (retry) {
          res.set('Retry-After', String(retry)).status(429).json({
            code: 'LOCATION_RETRY',
            message: 'Your device location changed unexpectedly. Wait a minute and try again, or choose a city or Anywhere.',
          });
          return undefined;
        }
        // Rejected readings must not exhaust the hourly allowance for changing location.
        const retryAt = await locationRetryAt(current, {
          latitude: changes.latitude, longitude: changes.longitude,
        });
        if (retryAt) {
          rateLimitResponse(res, "LOCATION_LIMIT", LOCATION_LIMIT_MESSAGE, retryAt);
          return undefined;
        }
      }
      const updated = await storage.updateUser(id, changes);
      if (updated && finish) {
        gps.record(id, updated);
        finish(updated.id);
      }
      return updated;
    } finally {
      finish?.();
    }
  }
  const localAccess: RequestHandler = (req, res, next) => {
    const state = visits.visit((req as any).user);
    if (state !== 'ok') { cityDenied(res, state); return; }
    next();
  };
  if (process.env.NODE_ENV === 'production') {
    monitorCapacity(app, httpServer, admission,
      pauseSlow ? { watch: new SlowWatch(), notify: notifyHold } : undefined);
  }
  // Tests drive checkReviewHold themselves; a background timer there would
  // race the TRUNCATE between tests.
  if (pauseReview && process.env.NODE_ENV !== 'test') {
    httpServer.once('close', startReviewHold(admission, notifyHold));
  }
  if (admission.limit) console.log(`Pausing new signups at ${admission.limit} active accounts`);
  if (gated) {
    app.get(['/', '/index.html'], landingLimiter, (req, res, next) => {
      // A cookie is only a hint for displaying the sign-in screen. Every
      // actual signup still needs a reservation, regardless of cookies.
      if (req.cookies?.sessionToken || req.query.returning === '1' || !admission.snapshot().full) {
        return next();
      }
      res.status(503).set({ 'Retry-After': '60', 'Cache-Control': 'no-store' })
        .sendFile('waiting.html', { root: 'client/public' });
    });
  }

  // GET /api/signup/check and the apps' /human-check page.
  registerTurnstileRoutes(app);

  // Public yes/no for the sign-up screens: no count, no reason. The proxy's
  // manual pause is not visible here; a sign-up it refuses still answers
  // SIGNUP_BUSY, so the client behaves the same.
  app.get('/api/signup/status', signupStatusLimiter, (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ full: admission.snapshot().full });
  });

  app.get('/api/admin/capacity', requireAccess("settings"), apiLimiter, (_req, res) => {
    res.set('Cache-Control', 'no-store').json(admission.snapshot());
  });

  // WebSocket server setup
  // maxPayload bounds a single frame at the protocol layer (ws default is 100 MiB).
  // Without it, an oversized frame is fully buffered before the app-level 1.5 MB
  // check below can reject it — a cheap memory-DoS lever for one client. 2 MB sits
  // just above the app cap so legitimate ~1.5 MB voice frames still reach the
  // graceful in-app error. (audit A2)
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 2_000_000 });
  activeWss = wss;

  wss.on('connection', async (ws: WebSocket, req) => {
    // Install before any asynchronous authentication work. A delayed close
    // from a replaced socket must never evict the new connection.
    let owner: string | undefined;
    watchSocket(ws, () => {
      if (owner && live.remove(owner, ws)) visits.disconnect(owner);
    });

    // Hash IP for security logging (WebSocket bypasses Express middleware)
    const hashedIp = hashWebSocketIp(req);
    
    // Validate origin header for security (always validate, but be permissive in dev)
    const origin = req.headers.origin;

    if (origin) {
      if (!runtimeOrigins.has(origin)) {
        if (process.env.NODE_ENV === 'production') {
          // In production, reject unauthorized origins
          console.warn(`WebSocket connection rejected from unauthorized origin: ${origin}`);
          logSecurityEvent({
            event: SecurityEvent.AUTH_FAILURE,
            ipAddress: hashedIp,
            additionalData: { method: 'websocket', reason: 'invalid_origin', origin }
          });
          ws.close(1008, 'Unauthorized origin');
          return;
        } else {
          // In development, log warning but allow connection
          console.warn(`WebSocket connection from unrecognized origin (dev mode): ${origin}`);
        }
      }
    }

    // Parse cookies from WebSocket upgrade request (browsers automatically send cookies)
    const cookieHeader = req.headers.cookie;
    let sessionToken: string | undefined;
    // Method 1: Try httpOnly cookie first (web browsers)
    if (cookieHeader) {
      const cookies: Record<string, string> = {};
      cookieHeader.split(';').forEach(cookie => {
        const [key, value] = cookie.trim().split('=');
        if (key && value) {
          cookies[key] = value;
        }
      });
      sessionToken = cookies.sessionToken;
    }

    // Method 2: Try query parameter token (mobile apps - React Native can't send cookies with WebSocket)
    if (!sessionToken && req.url) {
      try {
        const url = new URL(req.url, `http://${req.headers.host}`);
        const queryToken = url.searchParams.get('token');
        if (queryToken) {
          sessionToken = queryToken;
          if (process.env.NODE_ENV === 'development') {
            console.log('WebSocket auth via query parameter token');
          }
        }
      } catch (e) {
        // URL parsing failed, continue without query token
      }
    }

    // Authenticate using session token (from cookie or query param)
    if (!sessionToken) {
      console.warn('WebSocket connection rejected: no session cookie');
      ws.send(JSON.stringify({ type: 'error', message: 'Authentication required' }));
      ws.close(1008, 'Authentication required');
      return;
    }

    const authenticatedUser = await storage.getUserBySessionToken(sessionToken);
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!authenticatedUser) {
      console.warn('WebSocket connection rejected: invalid session');
      logSecurityEvent({
        event: SecurityEvent.AUTH_FAILURE,
        ipAddress: hashedIp,
        additionalData: { method: 'websocket', reason: 'invalid_session' }
      });
      ws.send(JSON.stringify({ type: 'error', message: 'Invalid session' }));
      ws.close(1008, 'Invalid session');
      return;
    }

    // Security: Check if user is banned
    const { ban, held } = await getSessionAccess(authenticatedUser.id);
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ban) {
      logSecurityEvent({
        event: SecurityEvent.AUTH_FAILURE,
        ipAddress: hashedIp,
        additionalData: { method: 'websocket', reason: 'user_banned', userId: authenticatedUser.id }
      });
      ws.send(JSON.stringify({ type: 'error', ...bannedResponse }));
      ws.close(1008, 'Account banned');
      return;
    }

    if (held) {
      closeForReview(authenticatedUser.id, ws);
      return;
    }

    owner = authenticatedUser.id;
    const query = new URLSearchParams(req.url?.split('?')[1]);
    // A returning visitor may chat even while local discovery is full.
    visits.visit(authenticatedUser);
    live.add(authenticatedUser.id, ws, { session: sessionToken, device: deviceOf(query, sessionToken) });
    await storage.updateUserLastActive(authenticatedUser.id, authenticatedUser.lastActive);
    // The sign-in may have ended while this was being admitted.
    if (!await storage.getUserBySessionToken(sessionToken)) endLiveSessions(owner, { session: sessionToken });
    if (ws.readyState !== WebSocket.OPEN) return;
    const heartbeat = query.get('heartbeat') === '1';
    ws.send(JSON.stringify({ type: 'authenticated', userId: authenticatedUser.id, ...(heartbeat && { heartbeat }) }));
    if (heartbeat) startBrowserHeartbeat(ws);

    // Debug logging - development only
    if (process.env.NODE_ENV === 'development') {
      console.log(`WebSocket authenticated for user ${authenticatedUser.id}`);
    }

    ws.on('message', async (data) => {
      try {
        // Validate message size (1.5MB max for audio messages)
        const dataString = data.toString();
        if (dataString.length > 1500000) { // 1.5MB max message size (for voice messages)
          ws.send(JSON.stringify({ type: 'error', message: 'Message too large' }));
          return;
        }

        const message = JSON.parse(dataString);

        // Throttle EVERY frame once, up front — including ping and unknown types,
        // which previously bypassed the per-branch checks entirely (a parse/echo
        // flood vector). One token per frame; the specialized branches below no
        // longer re-check. (audit B2)
        const frameOk = await checkWebSocketRateLimit(authenticatedUser.id);
        if (!frameOk) {
          logSecurityEvent({
            event: SecurityEvent.RATE_LIMIT_EXCEEDED,
            userId: authenticatedUser.id,
            ipAddress: hashedIp,
            additionalData: { method: 'websocket_frame' },
          });
          ws.send(JSON.stringify({ type: 'error', message: 'Rate limit exceeded. Please slow down.' }));
          return;
        }

        if (await hasSafetyHold(authenticatedUser.id)) {
          closeForReview(authenticatedUser.id, ws, message.clientId, message.receiverId);
          return;
        }

        // Handle ping - respond with pong for heartbeat monitoring
        if (message.type === 'ping') {
          ws.send(JSON.stringify({
            type: 'pong',
            timestamp: Date.now()
          }));
          return;
        }

        // "… is typing": pass it on to the other person. It is a presence signal,
        // so it goes only to someone the sender already has a conversation with
        // and never across an ignore, and a refusal is silent.
        if (message.type === 'typing') {
          const receiverId = message.receiverId;
          if (typeof receiverId !== 'string' || receiverId === authenticatedUser.id) return;
          if (!isUserOnline(receiverId)) return;
          if (!(await storage.hasConversation(authenticatedUser.id, receiverId))) return;
          if ((await getHiddenUserIds(authenticatedUser.id)).has(receiverId)) return;
          sendToUser(receiverId, { type: 'typing', senderId: authenticatedUser.id, active: message.active !== false });
          return;
        }

        // The app says whether it is on screen, so a message that arrives while
        // it is not can also go out as a push. Anything but a yes or no is ignored.
        if (message.type === 'appState') {
          if (typeof message.active === 'boolean') setAppActive(ws, message.active);
          return;
        }

        if (message.type && String(message.type).startsWith("duel")) {
          // Rate-limited once at the top of the handler (audit B2).
          const handled = await handleDuelWsMessage(
            authenticatedUser.id, authenticatedUser.username, message, ws, sendToUser,
          );
          if (handled) return;
        }

        if (message.type && String(message.type).startsWith("voiceNote")) {
          // Rate-limited once at the top of the handler (audit B2).
          // Client confirms a successful play (or a failure/timeout) so the server can
          // write the terminal accepted/missed marker with the shared idempotency guard.
          if (message.type === VOICE_NOTE_WS.RESOLVE) {
            // Phase-1 voice kill-switch also covers RESOLVE (which returns before
            // handleVoiceNoteWsMessage's gate). Fail closed. See spec §4a.
            if (!hasVoiceAccess(authenticatedUser)) return;
            await resolveOffer(voiceNoteDeps, message.offerId, message.outcome, authenticatedUser.id);
            return;
          }
          const handled = await handleVoiceNoteWsMessage(
            authenticatedUser.id, authenticatedUser.username, message, voiceNoteDeps,
          );
          if (handled) return;
        }

        if (message.type === 'sendMessage') {
          const { receiverId, content, messageType, audioData, audioDuration } = message;
          const clientId = typeof message.clientId === "string" ? message.clientId.slice(0, 80) : undefined;

          // Handle audio messages
          const isAudioMessage = messageType === 'audio';

          // Phase-1 voice kill-switch for the legacy audio-message path. Fail closed. See spec §4a.
          if (isAudioMessage && !hasVoiceAccess(authenticatedUser)) {
            ws.send(JSON.stringify({ type: 'error', message: 'Voice messages are currently unavailable' }));
            return;
          }

          if (isAudioMessage) {
            // Validate audio message
            if (!audioData || typeof audioData !== 'string') {
              ws.send(JSON.stringify({ type: 'error', message: 'Audio data is required for voice messages' }));
              return;
            }

            // Validate base64 format (basic check)
            if (!/^[A-Za-z0-9+/=]+$/.test(audioData)) {
              ws.send(JSON.stringify({ type: 'error', message: 'Invalid audio data format' }));
              return;
            }

            // Validate audio size (max ~1MB base64 = ~750KB audio)
            if (audioData.length > 1000000) {
              ws.send(JSON.stringify({ type: 'error', message: 'Audio file too large (max 30 seconds)' }));
              return;
            }

            // Validate duration
            if (!audioDuration || typeof audioDuration !== 'number' || audioDuration < 1 || audioDuration > 30) {
              ws.send(JSON.stringify({ type: 'error', message: 'Audio duration must be between 1 and 30 seconds' }));
              return;
            }
          } else {
            // Validate text message content
            if (!content || typeof content !== 'string') {
              ws.send(JSON.stringify({ type: 'error', message: 'Invalid message content' }));
              return;
            }

            // Validate content length (max 5000 characters for WebSocket messages)
            if (content.length > 5000) {
              ws.send(JSON.stringify({ type: 'error', message: 'Message too long (max 5000 characters)' }));
              return;
            }

            if (content.trim().length === 0) {
              ws.send(JSON.stringify({ type: 'error', message: 'Message cannot be empty' }));
              return;
            }
          }

          // User is already authenticated from cookie-based WebSocket connection
          const user = authenticatedUser;

          // Per-recipient cap on top of the frame-level throttle (audit B2): stops
          // one user notification-bombing a single victim, since each offline DM
          // spawns a push. 15/min to any one recipient is well above normal chat. (audit B4)
          const convoOk = await withinConversationLimit(user.id, receiverId);
          if (!convoOk) {
            logSecurityEvent({
              event: SecurityEvent.RATE_LIMIT_EXCEEDED,
              userId: user.id,
              ipAddress: hashedIp,
              additionalData: { method: 'websocket_conversation' }
            });
            ws.send(JSON.stringify({ type: 'error', receiverId, clientId, message: CONVERSATION_LIMIT_MESSAGE }));
            return;
          }

          if (!isAudioMessage) {
            const refusal = await checkBeforePublish(user.id, "text", sanitizeText(content, 5000), receiverId);
            if (refusal) {
              if (refusal.code === "SAFETY_REVIEW") closeForReview(user.id, ws, clientId, receiverId);
              else ws.send(JSON.stringify({type:"error", ...refusal, clientId, receiverId}));
              return;
            }
          }

          // Check if receiver is a bot
          const isBotMessage = await storage.isBotUser(receiverId);
          if (isBotMessage) {
            // Save user's message to the bot first
            const sanitizedContent = sanitizeText(content, 5000);
            const userMessage = await storage.createMessage({
              senderId: user.id,
              receiverId,
              content: sanitizedContent
            });

            // Confirm message sent to sender
            ws.send(JSON.stringify({
              type: 'messageSent',
              message: userMessage
            }));
            showOnOwnDevices(user, userMessage, { except: ws });

            // Route to appropriate bot handler based on bot type
            const botType = await storage.getBotType(receiverId);
            if (botType === 'triviabot') {
              await handleTriviaBotMessage(user.id, content, user);
            } else if (botType === 'supportbot') {
              await handleSupportBotMessage(user.id, content, user);
            }
            return;
          }

          // Moderation restriction — neutral error, same wording as the ignore path (don't leak which).
          if (!(await canSendUnderRestriction(user.id, receiverId))) {
            ws.send(JSON.stringify({ type: 'error', receiverId, clientId, message: 'Unable to send message' }));
            return;
          }

          const refusal = await dmRefusal(user.id, receiverId);
          if (refusal) {
            ws.send(JSON.stringify({ type: 'error', message: refusal.message, receiverId, clientId }));
            return;
          }

          // Last check before saving: it uses up the sender's daily allowance.
          const outreach = await checkOutreach(user, receiverId, isAudioMessage ? null : content);
          if (outreach.refusal) {
            ws.send(JSON.stringify({ type: 'error', receiverId, clientId, message: outreach.refusal.message }));
            return;
          }

          // Prepare message data based on type
          const messageData: {
            senderId: string;
            receiverId: string;
            content: string;
            messageType?: string;
            audioData?: string;
            audioDuration?: number;
            replyToId?: string | null;
          } = {
            senderId: user.id,
            receiverId,
            content: isAudioMessage ? '[Voice Message]' : sanitizeText(content, 5000),
            messageType: isAudioMessage ? 'audio' : 'text',
            // Kept only when it names a message between these two people.
            replyToId: await resolveReplyTarget(user.id, receiverId, message.replyToId),
          };

          // Add audio data for voice messages
          if (isAudioMessage) {
            messageData.audioData = audioData;
            messageData.audioDuration = audioDuration;
          }

          const newMessage = await storage.createMessage(messageData);
          const [quotedMessage] = await withReplyPreviews([newMessage]);
          if (!isAudioMessage) {
            queueMessageFlag({ userId: user.id, receiverId, kind: 'text', itemId: newMessage.id, text: newMessage.content, createdAt: newMessage.createdAt ?? undefined, categories: outreach.categories });
          }

          // Send to receiver if online
          if (isUserOnline(receiverId)) {
            sendToUser(receiverId, {
              type: 'newMessage',
              message: {
                ...(await recipientMessages([quotedMessage], receiverId, user.id))[0],
                // A long-lived socket may predate a change to the sender’s privacy settings.
                sender: {...sanitizeUserData(user), lastActive: null}
              }
            });
          }
          if (receiverWantsPush(receiverId)) {
            // No open connection, or the app is not on screen: push as well.
            try {
              const { sendMessageNotification } = await import('./notificationService');
              const notificationContent = isAudioMessage ? '🎤 Voice message' : messageData.content;
              await sendMessageNotification(
                receiverId,
                user.username,
                notificationContent,
                user.id
              );
            } catch (notifError) {
              console.error('Failed to send push notification:', notifError);
              // Don't fail the message send if notification fails
            }
          }

          // Confirm to sender
          ws.send(JSON.stringify({
            type: 'messageSent',
            message: quotedMessage
          }));
          showOnOwnDevices(user, quotedMessage, { except: ws });
        }
      } catch (error) {
        console.error('WebSocket message error:', error);
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' }));
      }
    });
  });

  // Helper function to send bot messages
  // There may be no live connection: the app sends messages over HTTP, also while
  // its own is down. The reply is saved either way and shows when the chat is
  // loaded again.
  async function sendBotMessage(userId: string, botUser: User, content: string) {
    const message = await storage.createMessage({
      senderId: botUser.id,
      receiverId: userId,
      content
    });

    sendToUser(userId, {
      type: 'newMessage',
      message: {
        ...message,
        sender: sanitizeUserData(botUser)
      }
    });
  }

  // Handle TriviaBot messages
  async function handleTriviaBotMessage(userId: string, userMessage: string, authenticatedUser: User) {
    const triviaBot = await storage.getBotUser('triviabot');
    if (!triviaBot) {
      console.error('TriviaBot not found');
      return;
    }

    const messageContent = userMessage.toLowerCase().trim();
    let session = await storage.getActiveGameSession(userId);

    // Handle "help" command
    if (messageContent === 'help' || messageContent === '?') {
      const helpMessage = `📚 TriviaBot Commands:

🎮 Game Commands:
• start, play, yes - Start a new trivia game
• play <interest> - Play with specific interest (e.g., "play science")
• play all - Play with all your interests
• stop, quit, exit - End current game
• restart, new game - Restart with a new game
• skip, next - Skip current question
• score, stats - Show your current score

📋 Interest Commands:
• interests - Show your interests and current filter
• set <interest> - Filter questions by interest
• set all - Use all your interests (default)

❓ Other Commands:
• help, ? - Show this help message

💡 How to Play:
Type your answer as a number (1-4) or the full answer text!
Answer correctly to earn points and advance difficulty levels.

🎯 This is Practice mode — play solo to warm up. Ready to compete? Open the Duels tab to challenge real players head-to-head.`;
      await sendBotMessage(userId, triviaBot, helpMessage);
      return;
    }

    // Handle "interests" command - show user's interests and current filter
    if (messageContent === 'interests') {
      const userInterests = await storage.getUserInterests(userId);

      if (userInterests.length === 0) {
        await sendBotMessage(userId, triviaBot, `You don't have any interests selected yet! Please add some interests to your profile to play trivia.`);
        return;
      }

      const currentFilter = session?.activeInterests;
      let filterStatus = '';

      if (!currentFilter || currentFilter.length === 0) {
        filterStatus = '✅ Using ALL interests (no filter)';
      } else {
        filterStatus = `🎯 Filtered to: ${currentFilter.join(', ')}`;
      }

      const interestsMessage = `📋 Your Interests:

${userInterests.map(i => `• ${i}`).join('\n')}

${filterStatus}

💡 Commands:
• "play <interest>" - Play with specific interest
• "set <interest>" - Change filter
• "set all" - Use all interests`;

      await sendBotMessage(userId, triviaBot, interestsMessage);
      return;
    }

    // Handle "score" or "stats" command
    if ((messageContent === 'score' || messageContent === 'stats') && session) {
      const statsMessage = `📊 Your Stats:

Score: ${session.score || 0} points
Questions Answered: ${session.totalQuestionsAnswered || 0}
Current Streak: ${session.correctStreak || 0}
Current Difficulty: ${session.currentDifficulty}

Keep going! Type your answer or 'skip' to move to the next question.`;
      await sendBotMessage(userId, triviaBot, statsMessage);
      return;
    }

    // Handle "set <interest>" or "set all" command - change filter during game
    if (messageContent.startsWith('set ')) {
      const args = messageContent.split(' ').slice(1); // Get everything after "set"
      const filterArg = args.join(' ').trim();

      if (!session) {
        await sendBotMessage(userId, triviaBot, 'No active game. Type "play" to start a new game, or "play <interest>" to filter by interest.');
        return;
      }

      const userInterests = await storage.getUserInterests(userId);

      if (userInterests.length === 0) {
        await sendBotMessage(userId, triviaBot, `You don't have any interests selected! Please add some interests to your profile.`);
        return;
      }

      // Handle "set all"
      if (filterArg === 'all') {
        await storage.updateGameSession(session.id, {
          activeInterests: null
        });
        await sendBotMessage(userId, triviaBot, `✅ Filter cleared! Now using ALL your interests: ${userInterests.join(', ')}`);
        return;
      }

      // Validate interest exists and user has it
      const normalizedInterest = filterArg.charAt(0).toUpperCase() + filterArg.slice(1).toLowerCase();

      if (!INTERESTS.includes(normalizedInterest as any)) {
        await sendBotMessage(userId, triviaBot, `❌ "${filterArg}" is not a valid interest. Type "interests" to see available interests.`);
        return;
      }

      if (!userInterests.includes(normalizedInterest)) {
        await sendBotMessage(userId, triviaBot, `❌ You don't have "${normalizedInterest}" in your interests. Type "interests" to see your interests.`);
        return;
      }

      // Update filter to single interest
      await storage.updateGameSession(session.id, {
        activeInterests: [normalizedInterest]
      });
      await sendBotMessage(userId, triviaBot, `🎯 Filter set! Now showing only ${normalizedInterest} questions.`);
      return;
    }

    // Handle "stop", "quit", or "exit" command
    if (messageContent === 'stop' || messageContent === 'quit' || messageContent === 'exit') {
      if (session) {
        const finalScore = session.score || 0;
        const totalAnswered = session.totalQuestionsAnswered || 0;
        await storage.endGameSession(session.id);
        await sendBotMessage(userId, triviaBot, `Game ended! 🎮

Final Score: ${finalScore} points
Questions Answered: ${totalAnswered}

Thanks for playing! Type 'start' or 'play' anytime to begin a new game.`);
      } else {
        await sendBotMessage(userId, triviaBot, 'No active game to stop. Type "start" or "play" to begin a new game!');
      }
      return;
    }

    // Handle "skip" or "next" command during active game
    if ((messageContent === 'skip' || messageContent === 'next') && session && session.currentQuestionId) {
      try {
        const question = await storage.getTriviaQuestion(session.currentQuestionId);
        if (!question) {
          await sendBotMessage(userId, triviaBot, 'Error: Question not found. Please type "start" to begin a new game.');
          return;
        }

        // Record as incorrect (skipped)
        await storage.recordAnswer(
          session.id,
          question.id,
          'SKIPPED',
          false,
          session.currentDifficulty
        );

        // Update session - move to easier difficulty on skip
        const newDifficulty = TriviaGameEngine.getNextDifficulty(session.currentDifficulty, false);
        await storage.updateGameSession(session.id, {
          currentDifficulty: newDifficulty,
          correctStreak: 0,
          totalQuestionsAnswered: (session.totalQuestionsAnswered ?? 0) + 1,
          lastActivityAt: new Date()
        });

        await sendBotMessage(userId, triviaBot, `⏭️ Skipped! The answer was: ${question.correctAnswer}

Moving to ${newDifficulty} difficulty.`);

        // Get and send next question
        const updatedSession = await storage.getActiveGameSession(userId);
        if (updatedSession) {
          const nextQuestion = await TriviaGameEngine.getNextQuestion(userId, updatedSession);
          const nextFormatted = TriviaGameEngine.formatQuestion(nextQuestion);
          const nextQuestionMessage = TriviaGameEngine.formatQuestionMessage(nextFormatted);

          await storage.updateGameSession(updatedSession.id, {
            currentAnswerOrder: nextFormatted.answers
          });

          await sendBotMessage(userId, triviaBot, nextQuestionMessage);
        }
      } catch (error: any) {
        console.error('Error skipping question:', error);
        await sendBotMessage(userId, triviaBot, `Error skipping question: ${error.message}`);
      }
      return;
    }

    // Handle "start", "play", or "Yes" to start game (with optional interest filter)
    if ((messageContent === 'yes' || messageContent === 'start' || messageContent.startsWith('play')) && !session) {
      try {
        let activeInterests: string[] | null = null;
        const userInterests = await storage.getUserInterests(userId);

        if (userInterests.length === 0) {
          await sendBotMessage(userId, triviaBot, `You don't have any interests selected! Please add some interests to your profile to play trivia.`);
          return;
        }

        // Check if "play <interest>" or "play all" was used
        if (messageContent.startsWith('play ')) {
          const args = messageContent.split(' ').slice(1); // Get everything after "play"
          const filterArg = args.join(' ').trim();

          if (filterArg && filterArg !== 'all') {
            // Normalize interest name (capitalize first letter)
            const normalizedInterest = filterArg.charAt(0).toUpperCase() + filterArg.slice(1).toLowerCase();

            if (!INTERESTS.includes(normalizedInterest as any)) {
              await sendBotMessage(userId, triviaBot, `❌ "${filterArg}" is not a valid interest. Type "interests" to see available interests.`);
              return;
            }

            if (!userInterests.includes(normalizedInterest)) {
              await sendBotMessage(userId, triviaBot, `❌ You don't have "${normalizedInterest}" in your interests. Type "interests" to see your interests.`);
              return;
            }

            activeInterests = [normalizedInterest];
          }
          // If "play all" or just "play", activeInterests stays null (use all)
        }

        session = await storage.createGameSession(userId, activeInterests);

        // Get first question
        const question = await TriviaGameEngine.getNextQuestion(userId, session);
        const formatted = TriviaGameEngine.formatQuestion(question);
        const questionMessage = TriviaGameEngine.formatQuestionMessage(formatted);

        // Store the shuffled answer order so we can parse user's numeric answer correctly
        await storage.updateGameSession(session.id, {
          currentAnswerOrder: formatted.answers
        });

        // Add filter status to welcome message
        let filterStatus = '';
        if (activeInterests && activeInterests.length > 0) {
          filterStatus = `\n\n🎯 Filtering questions to: ${activeInterests.join(', ')}`;
        }

        await sendBotMessage(userId, triviaBot, `${questionMessage}${filterStatus}`);
      } catch (error: any) {
        console.error('Error starting trivia game:', error);
        await sendBotMessage(userId, triviaBot, `Sorry, there was an error starting the game: ${error.message}`);
      }
      return;
    }

    // Handle "No" response
    if (messageContent === 'no' && !session) {
      await sendBotMessage(userId, triviaBot, 'No problem! Type "start" or "play" whenever you want to play trivia. Type "help" to see all commands.');
      return;
    }

    // Commands typed while a question is open. They come before the answer
    // below, which used to mark "restart" and "play science" as wrong answers.
    // A game without an open question (loading the first one failed) starts
    // again on either.
    const openQuestion = !!session?.currentQuestionId;
    const midGame = session
      ? midGameCommand(userMessage, openQuestion ? session.currentAnswerOrder ?? [] : [])
      : null;
    if (midGame === 'play' && openQuestion) {
      await sendBotMessage(userId, triviaBot, 'You are already in a game. Answer the question above, or type "restart" for a new game or "set <interest>" to change the topic.');
      return;
    }
    if (midGame && session) {
      const oldScore = session.score || 0;
      await storage.endGameSession(session.id);
      await sendBotMessage(userId, triviaBot, `Previous game ended (Score: ${oldScore}). Starting a new game...`);

      // Start new game immediately
      try {
        const newSession = await storage.createGameSession(userId);
        const question = await TriviaGameEngine.getNextQuestion(userId, newSession);
        const formatted = TriviaGameEngine.formatQuestion(question);
        const questionMessage = TriviaGameEngine.formatQuestionMessage(formatted);

        await storage.updateGameSession(newSession.id, {
          currentAnswerOrder: formatted.answers
        });

        await sendBotMessage(userId, triviaBot, questionMessage);
      } catch (error: any) {
        console.error('Error restarting game:', error);
        await sendBotMessage(userId, triviaBot, `Sorry, there was an error starting a new game: ${error.message}`);
      }
      return;
    }

    // Handle answer during active game
    if (session && session.currentQuestionId) {
      try {
        // Handle regular trivia answer
        const question = await storage.getTriviaQuestion(session.currentQuestionId);
        if (!question) {
          await sendBotMessage(userId, triviaBot, 'Error: Question not found. Please type "Yes" to start a new game.');
          return;
        }

        // Use the stored answer order from the session
        const storedAnswerOrder = session.currentAnswerOrder || [];
        if (storedAnswerOrder.length === 0) {
          const formatted = TriviaGameEngine.formatQuestion(question);
          storedAnswerOrder.push(...formatted.answers);
        }

        const userAnswer = TriviaGameEngine.parseAnswer(userMessage, storedAnswerOrder);
        if (userAnswer === null) {
          for (const reply of TriviaGameEngine.notAnAnswer(question, storedAnswerOrder)) {
            await sendBotMessage(userId, triviaBot, reply);
          }
          return;
        }

        // Process trivia answer
        const result = await TriviaGameEngine.processAnswer(session.id, userAnswer);

        // Send feedback
        const feedback = TriviaGameEngine.formatFeedback(result, session.currentDifficulty);
        await sendBotMessage(userId, triviaBot, feedback);

        // Get and send next trivia question
        const updatedSession = await storage.getActiveGameSession(userId);
        if (updatedSession) {
          const nextQuestion = await TriviaGameEngine.getNextQuestion(userId, updatedSession);
          const nextFormatted = TriviaGameEngine.formatQuestion(nextQuestion);
          const nextQuestionMessage = TriviaGameEngine.formatQuestionMessage(nextFormatted);

          await storage.updateGameSession(updatedSession.id, {
            currentAnswerOrder: nextFormatted.answers
          });

          await sendBotMessage(userId, triviaBot, nextQuestionMessage);
        }
      } catch (error: any) {
        console.error('Error processing answer:', error);
        await sendBotMessage(userId, triviaBot, `Error processing your answer: ${error.message}. Type "Yes" to start a new game.`);
      }
      return;
    }

    // Default response if no active session and not saying yes/no
    if (!session) {
      // A bare answer digit with no active game is almost certainly a late
      // answer to a round the idle sweep already expired. Only fetch the last
      // session for that answer-shaped case (cheap pre-filter), and only claim
      // "expired" when the sweep — not the user — ended it (see
      // isLateAnswerToExpiredRound). Otherwise fall through to the generic
      // prompt.
      if (/^[1-9]$/.test(messageContent)) {
        const lastSession = await storage.getMostRecentGameSession(userId);
        if (isLateAnswerToExpiredRound(messageContent, lastSession)) {
          await sendBotMessage(userId, triviaBot, expiredRoundReply);
          return;
        }
      }
      await sendBotMessage(userId, triviaBot, 'Do you want to play trivia? Type "start" or "play" to begin, or "help" to see all commands!');
    }
  }

  // Handle SupportBot messages
  async function handleSupportBotMessage(userId: string, userMessage: string, authenticatedUser: User) {
    const supportBot = await storage.getBotUser('supportbot');
    if (!supportBot) {
      console.error('SupportBot not found');
      return;
    }

    const command = parseSupportCommand(userMessage);

    // Command 1: Help
    if (command.kind === 'help') {
      const helpMessage = `🤝 SupportBot - I'm here to help!

📖 Available Commands:
• "help" or "?" - Show this message
• "faq" - Browse FAQ topics
• Ask any question - I'll search for answers
• "report bug: [description]" - Report a bug
• "request feature: [description]" - Suggest a feature

💡 Examples:
• "How do I reset my password?"
• "report bug: Message send button is greyed out"
• "request feature: Pin favourite chats to the top"

Ask me anything about the app!`;
      await sendBotMessage(userId, supportBot, helpMessage);
      return;
    }

    // Command 2: FAQ List
    if (command.kind === 'faq') {
      const faqMessage = `📚 FAQ Categories:

🔐 Account
• Creating an account, signing in on a new device, signing out, email, passwords, your profile

✨ Features
• People nearby, interests, posts, TriviaBot, duels, friends, badges, ratings

🛡️ Safety
• Reports, threats, limits and bans, appeals, age

🔒 Privacy
• Your location, who can message you, online status, ignoring people

⚙️ Technical
• Troubleshooting, notifications, message problems

📋 General
• Community guidelines, contacting us, cost, other servers

💬 Ask me any question, or type a specific topic!`;
      await sendBotMessage(userId, supportBot, faqMessage);
      return;
    }

    // A topic from that list: its questions, each of which finds its answer
    if (command.kind === 'topic') {
      const entries = await storage.getFaqsByCategory(command.category);
      if (entries.length > 0) {
        await sendBotMessage(userId, supportBot, `📚 ${command.category[0].toUpperCase()}${command.category.slice(1)}

${entries.map(entry => `• ${entry.question}`).join('\n')}

💬 Type any of these questions to see the answer.`);
        return;
      }
    }

    if (command.kind === 'thanks') {
      await sendBotMessage(userId, supportBot, `You're welcome! Ask me anything about the app, or type "help" to see what I can do.`);
      return;
    }

    if (command.kind === 'howToReport') {
      await sendBotMessage(userId, supportBot, `🐞 To report a bug, send it here in one message, for example:

report bug: The send button is greyed out`);
      return;
    }

    // Command 3: Report Bug
    if (command.kind === 'bug') {
      const { description } = command;

      if (description.length < 10) {
        await sendBotMessage(userId, supportBot, '⚠️ Please describe the bug in the same message (at least 10 characters). For example: "report bug: The send button is greyed out"');
        return;
      }

      try {
        const report = await storage.createBugReport({
          userId,
          description: sanitizeText(description, 5000)
        });

        // TODO: Send email notification to admin (will be added in next phase)

        await sendBotMessage(userId, supportBot, `✅ Bug report submitted! Report ID: ${report.id.slice(0, 8)}

Our team will investigate this issue. Thank you for helping us improve!`);
      } catch (error) {
        console.error('Error creating bug report:', error);
        await sendBotMessage(userId, supportBot, '❌ Sorry, there was an error submitting your bug report. Please try again later.');
      }
      return;
    }

    // Command 4: Feature Request
    if (command.kind === 'feature') {
      const { description } = command;

      if (description.length < 10) {
        await sendBotMessage(userId, supportBot, '⚠️ Please describe the feature in the same message (at least 10 characters). For example: "request feature: Pin favourite chats to the top"');
        return;
      }

      try {
        const request = await storage.createFeatureRequest({
          userId,
          description: sanitizeText(description, 5000)
        });

        // TODO: Send email notification to admin (will be added in next phase)

        await sendBotMessage(userId, supportBot, `✅ Feature request submitted! Request ID: ${request.id.slice(0, 8)}

We appreciate your feedback and will review your suggestion!`);
      } catch (error) {
        console.error('Error creating feature request:', error);
        await sendBotMessage(userId, supportBot, '❌ Sorry, there was an error submitting your feature request. Please try again later.');
      }
      return;
    }

    // Command 5: FAQ Search (default for unmatched messages)
    try {
      const faqs = await storage.searchFaqs(userMessage);
      // How often there was no answer, never what was asked. A failed count
      // must not cost the person their reply.
      await countSupportQuestion(faqs.length > 0)
        .catch(() => console.error('SupportBot question count failed'));

      const contactAddress = () => getServerIdentity().then(identity => identity.operatorContact).catch(() => null);
      if (wantsBengali(userMessage) && (faqs.length === 0 || wantsBengali(faqs[0].question))) {
        const contact = faqs.length === 0 && await contactAddress();
        await sendBotMessage(userId, supportBot, faqs[0]?.answer
          ?? `এই প্রশ্নের উত্তর আমার জানা নেই। অন্যভাবে লিখে দেখুন${contact ? `, অথবা ${contact}-এ লিখুন` : ''}।`);
        return;
      }

      if (faqs.length > 0) {
        const bestMatch = faqs[0];
        const answer = `${bestMatch.answer}

💡 Not what you were looking for?
• Try rephrasing your question
• Type "faq" to browse topics
• Type "help" for more options`;
        await sendBotMessage(userId, supportBot, answer);
        return;
      }

      // No match found. Whoever runs this server may have named a contact
      // (admin panel, Joining tab): it is the way to a person.
      const contact = await contactAddress();
      const noMatchMessage = `❓ I couldn't find an answer to that question.

Here's how I can help:
• Type "faq" to browse all topics
• Try asking in different words
• "report bug: [description]" to report an issue
• "request feature: [description]" to suggest something new${contact ? `
• To reach a person: ${contact}` : ''}

I'm always learning! Your feedback helps me improve.`;
      await sendBotMessage(userId, supportBot, noMatchMessage);
    } catch (error) {
      console.error('Error searching FAQs:', error);
      await sendBotMessage(userId, supportBot, '❌ Sorry, there was an error processing your question. Please try again or type "help" for assistance.');
    }
  }

  // Helper function to send TriviaBot welcome message on login
  async function sendTriviaBotWelcome(userId: string) {
    try {
      const triviaBot = await storage.getWelcomeBot(userId);
      if (!triviaBot) return;

      // Create welcome message
      const welcomeMessage = await storage.createMessage({
        senderId: triviaBot.id,
        receiverId: userId,
        content: '🎮 Welcome to TriviaBot! Ready to test your knowledge?\n\nType "start" or "play" to begin, or "help" to see all commands!'
      });

      // Send via WebSocket if user is connected
      sendToUser(userId, {
        type: 'newMessage',
        message: {
          ...welcomeMessage,
          sender: sanitizeUserData(triviaBot)
        }
      });
    } catch (error) {
      console.error('Error sending TriviaBot welcome message:', error);
    }
  }

  // Middleware for anonymous session authentication
  // Supports both httpOnly cookies (secure, XSS-safe) and Authorization headers (backward compatibility)
  const authenticateSession = async (req: any, res: any, next: any) => {
    // Try httpOnly cookie first (secure method)
    let token = req.cookies?.sessionToken;

    // Fall back to Authorization header for backward compatibility
    if (!token) {
      token = req.headers.authorization?.replace('Bearer ', '');
    }

    if (!token) {
      return res.status(401).json({ message: 'No session token provided' });
    }

    const user = await storage.getUserBySessionToken(token);
    if (!user) {
      return res.status(401).json({ message: 'Invalid or expired session' });
    }

    // These handlers use the current session for account recovery only.
    // Do not update presence or expose staff notes on a restricted session.
    const accountOnly = ["/api/logout", "/api/csrf-token", "/api/ban-appeal"].includes(req.path);
    if (!accountOnly) {
      const { held, ban } = await getSessionAccess(user.id);
      if (ban) return res.status(403).json(bannedResponse);
      const ageCheck = ["/api/age-verification", "/api/age-verification/start", "/api/age-verification/refresh"].includes(req.path);
      if (held && !ageCheck) return res.status(403).json(heldResponse);
      await storage.updateUserLastActive(user.id, user.lastActive);
      admission.touch(user.id);
    }
    (req as any).user = user;
    next();
  };

  registerBanAppeals(app, authenticateSession);

  app.get("/api/age-verification", authenticateSession, apiLimiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json({check: await getAgeCheck((req as any).user.id)});
    } catch {
      res.status(503).json({message:"Age review unavailable."});
    }
  });

  for (const operation of ["start", "refresh"]) {
    app.post("/api/age-verification/" + operation, authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
      res.set("Cache-Control", "no-store");
      const userId = (req as any).user.id;
      try {
        if (operation === "start") {
          if (req.body?.continueToProvider !== true) return res.status(400).json({message:"Confirm before continuing."});
          const result = await startAgeCheck(userId);
          if (result) return res.json(result);
        } else {
          const check = await refreshAgeCheck({userId});
          if (check) return res.json({check});
        }
        res.status(409).json({message:"No eligible check. Refresh the account status or try again later."});
      } catch {
        res.status(503).json({message:"Could not reach the age check service. Your case remains open."});
      }
    });
  }

  initModerationNotices({ send: sendToUser });

  registerDuelRoutes(app, { authenticateSession, csrfProtection, sendToUser, isUserOnline, wantsPush: receiverWantsPush });

  const { registerFriendRoutes } = await import("./friendRoutes");
  registerFriendRoutes(app, {
    authenticateSession, csrfProtection, apiLimiter, friendRequestLimiter,
    notifyFriendRequest: (addresseeId, fromUsername) => {
      sendToUser(addresseeId, { type: 'friendRequest', from: fromUsername });
      if (!receiverWantsPush(addresseeId)) return;
      void import('./notificationService')
        .then(({ sendNotificationToUser }) => sendNotificationToUser(addresseeId, {
          title: 'New friend request',
          body: `${fromUsername} wants to be friends.`,
          data: { type: 'friend_request' },
        }, { type: 'message', priority: 'normal' }))
        .catch((error) => console.error('Friend request push failed:', error?.message ?? error));
    },
    notifyFriendsChanged: (userId, otherId) => { sendToUser(userId, { type: 'friendsChanged', userId: otherId }); },
  });

  registerBadgeRoutes(app, { authenticateSession, apiLimiter });

  // Android App Links: public assetlinks.json. Registered here (before the SPA/
  // static catch-all in server/index.ts) so Google's verifier fetch isn't swallowed.
  registerWellKnownRoutes(app);

  // "About this server": public, lets an app tell a CoffeeShop server from any other website.
  registerServerInfoRoutes(app);

  const { registerIosAttestationRoutes } = await import("./iosAttestationRoutes");
  registerIosAttestationRoutes(app, { authenticateSession, csrfProtection, apiLimiter });

  // Lightweight expiry sweep (no external scheduler needed for Phase 1).
  setInterval(() => { expireStaleDuels().catch(err => console.error("duel expiry sweep failed", err)); }, 5 * 60 * 1000);

  // Authentication middleware for anonymous users
  // Supports both httpOnly cookies (secure, XSS-safe) and Authorization headers (backward compatibility)
  const authenticateUser = async (req: any, res: any, next: any) => {
    // Try httpOnly cookie first (secure method)
    let token = req.cookies?.sessionToken;
    
    // Fall back to Authorization header for backward compatibility
    if (!token) {
      token = req.headers.authorization?.replace('Bearer ', '');
    }
    
    if (token) {
      const user = await storage.getUserBySessionToken(token);
      if (user) {
        (req as any).user = user;
        await storage.updateUserLastActive(user.id, user.lastActive);
        return next();
      }
    }
    
    return res.status(401).json({ message: 'Unauthorized' });
  };

  // Voice-note ICE servers (STUN default; TURN via VOICE_ICE_SERVERS env). Authed
  // so anonymous scrapers can't harvest TURN credentials.
  app.get("/api/voice/ice-servers", authenticateSession, apiLimiter, (req, res) => {
    res.json({ iceServers: parseIceServers(process.env.VOICE_ICE_SERVERS) });
  });

  // Get CSRF token (requires authentication)
  app.get('/api/csrf-token', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      const session = sessionCredential(req);
      if (!session) return res.sendStatus(401);
      const token = await storage.generateCsrfToken(user.id, session);
      res.set("Cache-Control", "no-store").json({ csrfToken: token, userId: user.id });
    } catch (error) {
      console.error('Error generating CSRF token:', error);
      res.status(500).json({ message: 'Failed to generate CSRF token' });
    }
  });

  // Logout endpoint - clears httpOnly session cookie and deletes server-side session.
  // Intentionally CSRF-exempt (audit B11): a cross-site forged POST can't succeed
  // because the sessionToken cookie is sameSite=strict, so authenticateSession fails
  // before any action — and logout must not itself fail on a stale CSRF token. The
  // web/mobile clients deliberately omit the CSRF header here.
  app.post('/api/logout', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      // Extract session token
      let token = req.cookies?.sessionToken;
      if (!token) {
        token = req.headers.authorization?.replace('Bearer ', '');
      }
      
      // Delete session from database FIRST (prevents token reuse if captured)
      if (token) {
        await storage.deleteAnonymousSession(token);
        endLiveSessions(user.id, { session: token });
      }
      
      visits.release(user.id);
      // Then clear the httpOnly cookie
      res.clearCookie('sessionToken', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
        sameSite: 'strict',
        path: '/'
      });
      
      // Security logging: User logged out
      logSecurityEvent({
        event: SecurityEvent.USER_CREATED, // Reusing event type, ideally would be SESSION_DESTROYED
        userId: user.id,
        ipAddress: (req as any).hashedIp,
        additionalData: { action: 'logout', sessionInvalidated: !!token }
      });
      
      res.json({ message: 'Logged out successfully' });
    } catch (error) {
      console.error('Logout error:', error);
      res.status(500).json({ message: 'Failed to logout' });
    }
  });

  function busy(res: import("express").Response) {
    res.locals.signupBusy = true;
    return res.status(503).set({ 'Retry-After': '60', 'Cache-Control': 'no-store' })
      .json({ code: 'SIGNUP_BUSY', message: 'All tables are occupied. Please try again in a minute.' });
  }

  // Refuse busy retries before charging signup attempts. The handler
  // reserves a place after rate limiting in case capacity changed meanwhile.
  if (gated) {
    app.post('/api/users/anonymous', (_req, res, next) => {
      if (admission.snapshot().full) return busy(res);
      next();
    });
  }

  // Create anonymous user
  app.post('/api/users/anonymous', createUserLimiter, signupClientLimiter, unlessPaused("registrations"), async (req, res) => {
    try {
      const release = admission.reserve();
      if (!release) return busy(res);
      res.locals.releaseSignup = release;
      const startTime = Date.now();
      const { username, ageRange, gender, bio, interests, latitude, longitude, country, city, inviteCode, ageAttested } = req.body;
      
      // DEBUG: Log interests count received from frontend (dev only)
      if (process.env.NODE_ENV === 'development') {
        console.log('[BACKEND] POST /api/users/anonymous - Received interests: hasInterests=%s', Array.isArray(interests));
      }
      
      // DEBUG: Log location data presence (dev only — coordinates are user PII)
      if (process.env.NODE_ENV === 'development') {
        console.log('User creation - Location data received: lat?', latitude != null, 'lng?', longitude != null, 'hasCity?', !!city);
      }

      // 18+ attestation is mandatory at account creation.
      if (ageAttested !== true) {
        return res.status(400).json({ message: 'You must confirm you are 18 or older to continue' });
      }

      if (ageRange != null && ageRange !== "" && !AGE_RANGES.includes(ageRange)) {
        return res.status(400).json({ message: "Please choose a valid adult age range or leave it blank." });
      }

      // Network ban (admin "IP ban"): refuse with the same generic words as any
      // other refusal, so the visitor cannot tell it is their network.
      const signupIpHash: string | null = (req as any).hashedIp ?? null;
      if (signupIpHash && await storage.getActiveIpBan(signupIpHash)) {
        logSecurityEvent({
          event: SecurityEvent.RATE_LIMIT_EXCEEDED,
          ipAddress: signupIpHash,
          additionalData: { method: 'signup_ip_ban' },
        });
        return res.status(403).json({ message: SIGNUP_REFUSED_MESSAGE });
      }

      // Validate and sanitize username
      let finalUsername: string;
      if (username) {
        const sanitized = sanitizeUsername(username);
        if (!validateUsername(sanitized)) {
          return res.status(400).json({ message: 'Invalid username. Must be 3-15 characters, alphanumeric with underscores and hyphens only.' });
        }
        finalUsername = sanitized;
      } else {
        finalUsername = generateUsername();
      }
      if (process.env.NODE_ENV === 'development') {
        console.log(`Using username: ${finalUsername}`);
      }

      // Reject Antarctica placeholder coordinates (legacy sentinel values not allowed)
      if (country === 'Antarctica' || (latitude === -90 && longitude === 0)) {
        return res.status(400).json({ message: 'Invalid location. Antarctica coordinates are not allowed. Please select "Without Location" if you do not want to share your location.' });
      }

      // Validate coordinates independently if provided
      if (latitude !== undefined && latitude !== null) {
        if (typeof latitude !== 'number' || latitude < -90 || latitude > 90) {
          return res.status(400).json({ message: 'Invalid latitude. Must be a number between -90 and 90.' });
        }
      }
      if (longitude !== undefined && longitude !== null) {
        if (typeof longitude !== 'number' || longitude < -180 || longitude > 180) {
          return res.status(400).json({ message: 'Invalid longitude. Must be a number between -180 and 180.' });
        }
      }

      // Sanitize bio
      const sanitizedBio = bio ? sanitizeText(bio, 200) : null;

      // Validate bio length
      if (sanitizedBio && !validateTextLength(sanitizedBio, 0, 200)) {
        return res.status(400).json({ message: 'Bio must be 200 characters or less.' });
      }

      // With no account yet, refuse a contradictory or high-risk bio before
      // publishing a profile, issuing a session or consuming an invitation.
      const signupFinding = sanitizedBio && assessAge(normalizeForScan(sanitizedBio).plain);
      if (signupFinding && requiresHold(signupFinding)) {
        return res.status(403).json({ code:"SAFETY_SIGNUP", message:"This service is for adults aged 18 or older. We cannot create this profile." });
      }

      // No account has a confirmed email at sign-up: no links in the bio yet (server/newAccount.ts).
      const signupLinkRefusal = linkRefusal({ createdAt: null, isRegistered: false }, sanitizedBio);
      if (signupLinkRefusal) return res.status(400).json({ message: signupLinkRefusal });

      // Step 2: Create user with all related data in one optimized flow
      const userCreationStart = Date.now();

      // Validate interests array, then de-duplicate (case-preserving, first-occurrence
      // order) before the cap check and persistence — a client submitting the same
      // interest twice must not be rejected as over-cap, and the response echoed back
      // below must never contain a repeat (React duplicate-key warnings downstream).
      const filteredInterests = interests && Array.isArray(interests)
        ? interests.filter((i): i is string => typeof i === 'string' && INTERESTS.includes(i as any))
        : [];
      const validInterests = Array.from(new Set(filteredInterests));

      if (process.env.NODE_ENV === 'development') console.log('[BACKEND] POST /api/users/anonymous - After validation, validInterests:', validInterests);

      // Limit number of interests to prevent abuse
      if (validInterests.length > 10) {
        return res.status(400).json({ message: 'Maximum 10 interests allowed.' });
      }

      // Mobile may also send the city centre. Only the catalogue determines
      // manual coordinates, never treat a selected city as a GPS assertion.
      const selected = cityKey(country, city);
      if ((country != null || city != null) && !selected) {
        return res.status(400).json({ message: 'Select a valid city and country.' });
      }
      if (!selected && (latitude == null) !== (longitude == null)) {
        return res.status(400).json({ message: 'Provide latitude and longitude together.' });
      }
      let finalLatitude = selected ? CITY_COORDINATES[city].latitude : latitude;
      let finalLongitude = selected ? CITY_COORDINATES[city].longitude : longitude;

      // Apply coordinate rounding for privacy (0.001° = ~111m precision)
      // Round each coordinate independently if it's a valid number
      if (typeof finalLatitude === 'number' && !isNaN(finalLatitude)) {
        finalLatitude = roundCoordinate(finalLatitude);
      }
      if (typeof finalLongitude === 'number' && !isNaN(finalLongitude)) {
        finalLongitude = roundCoordinate(finalLongitude);
      }
      
      // DEBUG: Log final coordinates
      if (process.env.NODE_ENV === 'development') {
        console.log('User creation - Final coordinates: hasLat=%s, hasLng=%s, hasCity=%s', finalLatitude != null, finalLongitude != null, !!city);
      }

      // Is it a person? (server/turnstile.ts; off until its keys are set.) After the
      // cheap checks, because a token works once, and before anything about an
      // invitation code is given away or an account is created.
      const humanCheck = await verifyHumanCheck(req.body.turnstileToken);
      if (humanCheck !== 'ok') return refuseHumanCheck(res, humanCheck);

      // Joining rule (server/joinPolicy.ts). With no stored rule this is exactly the old
      // INVITE_GATE_ENABLED behaviour. joinLatitude/joinLongitude are the visitor's proof
      // of being at the venue: used for this check only — never stored, never logged, and
      // never copied into the profile location.
      const joinPolicy = await getJoinPolicy();
      const normalizedInvite = ruleUsesCode(joinPolicy.rule) ? normalizeCode(String(inviteCode ?? '')) : '';
      const inviteCodeValid = normalizedInvite ? await isCodeValid(normalizedInvite) : false;
      const joinDecision = evaluateJoin(joinPolicy, {
        inviteCodeValid,
        joinLat: req.body.joinLatitude,
        joinLng: req.body.joinLongitude,
      });
      if (!joinDecision.allowed) {
        return res.status(403).json({ message: JOIN_DENIAL_MESSAGES[joinDecision.reason], code: joinDecision.reason });
      }

      const slot = visits.reserve(selected);
      if (typeof slot !== 'function') return cityDenied(res, slot);
      res.locals.releaseCity = slot;
      // Use explicit null for missing coordinates (don't coerce 0 to null)
      const user = await storage.createUser({
        username: finalUsername,
        ageRange: ageRange !== null && ageRange !== undefined ? ageRange : null,
        gender: gender !== null && gender !== undefined ? gender : null,
        bio: sanitizedBio,
        latitude: finalLatitude !== null && finalLatitude !== undefined ? finalLatitude : null,
        longitude: finalLongitude !== null && finalLongitude !== undefined ? finalLongitude : null,
        country: country !== null && country !== undefined ? country : null,
        city: city !== null && city !== undefined ? city : null,
        isRegistered: false,
        ageAttestedAt: new Date(),
        joinedVia: joinDecision.via,
        signupIpHash,
      });

      // Claim the code only when it is what admitted this user. On a lost race, undo the user.
      if (joinDecision.via === 'code') {
        const claimed = await claimInviteCode(normalizedInvite, user.id);
        if (!claimed) {
          await db.delete(users).where(eq(users.id, user.id));
          sessionCache.invalidateUser(user.id);
          return res.status(403).json({ message: JOIN_DENIAL_MESSAGES.JOIN_CODE_REQUIRED, code: 'JOIN_CODE_REQUIRED' });
        }
      }

      // Before issuing credentials, enforce any temporary contact limit atomically
      // with its review case. An unavailable detector must not strand an admitted user.
      try {
        const prior = req.cookies?.sessionToken || req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
        const match = await checkSignupForEvasion(user, res.locals.signupBudget, prior);
        if (match === "session") await sendModerationNotice(user.id, "signup_review", "");
      } catch (error) {
        console.error("[banEvasion] Signup check unavailable", describeDbError(error));
      }

      if (signupFinding && user.bio) await checkBeforePublish(user.id, "bio", user.bio);
      if (user.bio) queueContentFlag({ userId: user.id, kind: 'bio', itemId: user.id, text: user.bio });

      // Privacy-safe logging: Only log boolean flags, never actual coordinates or city names
      const hasGPS = user.latitude !== null && user.latitude !== undefined &&
                     user.longitude !== null && user.longitude !== undefined;
      const hasCity = user.country !== null && user.country !== undefined &&
                      user.city !== null && user.city !== undefined;

      // Debug logging - development only
      if (process.env.NODE_ENV === 'development') {
        console.log('═══════════════════════════════════════════════════════');
        console.log('✅ USER CREATED:', user.username);
        console.log('Location data saved to database:');
        console.log('  GPS:', hasGPS ? '✓ Enabled' : '✗ None');
        console.log('  City:', hasCity ? '✓ Enabled' : '✗ None');
        if (!hasGPS && !hasCity) {
          console.log('  ⚠️  WARNING: User has NO location data - will only see global feed');
        }
        console.log('═══════════════════════════════════════════════════════');
      }
      
      // Security logging: User created
      // hasLocation checks for non-null/undefined values (0 is valid at equator/prime meridian)
      logSecurityEvent({
        event: SecurityEvent.USER_CREATED,
        userId: user.id,
        ipAddress: (req as any).hashedIp,
        additionalData: { 
          username: finalUsername,
          hasLocation: hasGPS
        }
      });
      
      // Generate avatar URL from user data
      const avatarUrl = generateAvatarFromUser({
        ...user,
        interests: validInterests
      });

      const sessionToken = randomUUID();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      await storage.finishAnonymousSignup(user.id, avatarUrl, validInterests, sessionToken, expiresAt);

      // Security logging: Session created
      logSecurityEvent({
        event: SecurityEvent.SESSION_CREATED,
        userId: user.id,
        ipAddress: (req as any).hashedIp
      });
      
      if (process.env.NODE_ENV === 'development') {
        console.log(`Total user setup took: ${Date.now() - userCreationStart}ms`);
        console.log(`Total user creation took: ${Date.now() - startTime}ms`);
      }
      
      // Convert the reservation to activity before the client connects.
      // The welcome message can still be running after the response.
      release();
      slot(user.id);
      gps.record(user.id, user);
      admission.touch(user.id);

      // Set httpOnly cookie for XSS protection (primary authentication method)
      res.cookie('sessionToken', sessionToken, {
        httpOnly: true,  // Cannot be accessed via JavaScript (XSS protection)
        secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED, // HTTPS only in production
        sameSite: 'strict', // CSRF protection
        maxAge: SESSION_TTL_MS, // matches the DB session expiry (SESSION_TTL_MS)
        path: '/'
      });
      
      res.json({
        user: { ...sanitizeCurrentUser(user), interests: validInterests, avatarUrl },
      });

      // Send TriviaBot welcome message
      await sendTriviaBotWelcome(user.id);
    } catch (error: any) {
      // Never log the raw error: Drizzle's message embeds the INSERT's parameters
      // (username, profile coordinates). Log only what identifies the failure.
      console.error('Create anonymous user error:', describeDbError(error));

      // Duplicate username = PostgreSQL unique violation (23505). Drizzle wraps the
      // driver error, so the code lives on `.cause` — see server/pgErrors.ts.
      const isDuplicateUsername = isUniqueViolation(error, 'username');

      if (isDuplicateUsername) {
        return res.status(409).json({
          message: 'Username already taken',
          code: 'DUPLICATE_USERNAME'
        });
      }

      res.status(500).json({ message: 'Failed to create user' });
    } finally {
      res.locals.releaseCity?.();
      res.locals.releaseSignup?.();
    }
  });

  // Update user profile
  app.put('/api/users/profile', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { username, ageRange, gender, bio, interests } = req.body;
      const user = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      console.log('[PROFILE UPDATE] Request received for user', user.id, '- usernameProvided:', !!username, '- usernameChanged:', username !== user.username);

      // Prepare update data
      const updateData: any = {};

      // Handle username change
      if (username && username !== user.username) {
        console.log('[PROFILE UPDATE] Username change detected, validating...');

        // Validate username
        if (!validateUsername(username)) {
          console.log('[PROFILE UPDATE] Username validation failed');
          return res.status(400).json({ message: 'Username must be 3-15 characters, alphanumeric with underscores/hyphens only.' });
        }

        // Sanitize username
        const sanitizedUsername = sanitizeUsername(username);
        console.log('[PROFILE UPDATE] Username sanitized: len=%s', sanitizedUsername.length);

        if (sanitizedUsername.length < 3 || sanitizedUsername.length > 15) {
          console.log('[PROFILE UPDATE] Sanitized username length check failed');
          return res.status(400).json({ message: 'Username must be 3-15 characters long.' });
        }

        updateData.username = sanitizedUsername;
        console.log('[PROFILE UPDATE] Added username to updateData');
      } else {
        console.log('[PROFILE UPDATE] No username change - skipping');
      }

      // Sanitize bio
      const sanitizedBio = bio ? sanitizeText(bio, 200) : null;

      // Validate bio length
      if (sanitizedBio && !validateTextLength(sanitizedBio, 0, 200)) {
        return res.status(400).json({ message: 'Bio must be 200 characters or less.' });
      }

      // A bio that is saved again unchanged keeps the link it already had.
      const bioLinkRefusal = sanitizedBio === user.bio ? null : linkRefusal(user, sanitizedBio);
      if (bioLinkRefusal) return res.status(400).json({ message: bioLinkRefusal });

      // Add other fields to update — validate demographics against the canonical
      // enums (mirrors PATCH /api/users/me). A truthy non-enum value is rejected;
      // an explicit null/empty still clears the field (`x || null`), as before.
      if (ageRange !== undefined) {
        if (ageRange && !AGE_RANGES.includes(ageRange as any)) {
          return res.status(400).json({ message: 'Invalid age range. Must be one of: ' + AGE_RANGES.join(', ') });
        }
        updateData.ageRange = ageRange || null;
      }
      if (gender !== undefined) {
        if (gender && !GENDERS.includes(gender as any)) {
          return res.status(400).json({ message: 'Invalid gender. Must be one of: ' + GENDERS.join(', ') });
        }
        updateData.gender = gender || null;
      }
      if (sanitizedBio !== undefined) updateData.bio = sanitizedBio;

      // Check if gender or ageRange changed (avatar regeneration trigger)
      const genderChanged = gender !== undefined && gender !== user.gender;
      const ageRangeChanged = ageRange !== undefined && ageRange !== user.ageRange;
      const shouldRegenerateAvatar = genderChanged || ageRangeChanged;

      if (sanitizedBio && await refuseUnsafeText(res,user.id,"bio",sanitizedBio)) return;
      console.log('[PROFILE UPDATE] About to update user', user.id);
      const updatedUser = await storage.updateUser(user.id, updateData);
      console.log('[PROFILE UPDATE] User updated successfully');
      if (sanitizedBio) queueContentFlag({ userId: user.id, kind: 'bio', itemId: user.id, text: sanitizedBio });

      if (interests && Array.isArray(interests)) {
        // Validate interests, then de-duplicate (case-preserving) before the cap
        // check and persistence — see the matching comment in POST /api/users/anonymous.
        const filteredInterests = interests.filter((i): i is string => typeof i === 'string' && INTERESTS.includes(i as any));
        const validInterests = Array.from(new Set(filteredInterests));

        // Limit number of interests
        if (validInterests.length > 10) {
          return res.status(400).json({ message: 'Maximum 10 interests allowed.' });
        }

        // Replace, never append: setUserInterests only inserts, so every profile
        // save used to store each interest once more (found 2026-12-25).
        await storage.updateUserInterests(user.id, validInterests);
      }

      const userInterests = await storage.getUserInterests(user.id);

      // Regenerate avatar if gender or ageRange changed
      if (shouldRegenerateAvatar && updatedUser) {
        console.log(`[AVATAR] Regenerating avatar for user ${user.id} due to profile changes`);
        const newAvatarUrl = generateAvatarFromUser({
          ...updatedUser,
          interests: userInterests
        });
        console.log('[AVATAR] New avatar URL generated for user', user.id);

        await storage.updateUser(user.id, { avatarUrl: newAvatarUrl });
        updatedUser.avatarUrl = newAvatarUrl;
      }

      if (!updatedUser) {
        return res.status(500).json({ message: 'Failed to update user' });
      }

      res.json({ ...sanitizeCurrentUser(updatedUser), interests: userInterests });
    } catch (error: any) {
      // Never log the raw error: Drizzle's message embeds the UPDATE's parameters
      // (username, coordinates). Log only what identifies the failure.
      console.error('[PROFILE UPDATE] ERROR CAUGHT:', describeDbError(error));

      // Duplicate username = PostgreSQL unique violation; see server/pgErrors.ts.
      const isDuplicateUsername = isUniqueViolation(error, 'username');

      console.log('[PROFILE UPDATE] Is duplicate username?', isDuplicateUsername);

      if (isDuplicateUsername) {
        console.log('[PROFILE UPDATE] Returning 409 duplicate username error');
        return res.status(409).json({
          message: 'Username already taken',
          code: 'DUPLICATE_USERNAME'
        });
      }

      console.log('[PROFILE UPDATE] Returning 500 generic error');
      res.status(500).json({ message: 'Failed to update user' });
    }
  });

  // Update user location
  app.post('/api/users/location', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { latitude, longitude } = req.body;
      const user = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      // Validate both coordinates independently (both must be provided)
      if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) {
        return res.status(400).json({ message: 'Both latitude and longitude are required.' });
      }

      // Reject Antarctica placeholder coordinates (legacy sentinel values not allowed)
      if (latitude === -90 && longitude === 0) {
        return res.status(400).json({ message: 'Invalid location. Antarctica coordinates are not allowed. Please use proper GPS coordinates or select "Without Location".' });
      }

      if (typeof latitude !== 'number' || latitude < -90 || latitude > 90) {
        return res.status(400).json({ message: 'Invalid latitude. Must be a number between -90 and 90.' });
      }

      if (typeof longitude !== 'number' || longitude < -180 || longitude > 180) {
        return res.status(400).json({ message: 'Invalid longitude. Must be a number between -180 and 180.' });
      }

      // Apply coordinate rounding for privacy (0.001° = ~111m precision)
      const roundedLatitude = roundCoordinate(latitude);
      const roundedLongitude = roundCoordinate(longitude);

      const slot = visits.reserve(null, user.id);
      if (typeof slot !== 'function') return cityDenied(res, slot);
      const updatedUser = await saveLocation(res, slot, user.id, {
        latitude: roundedLatitude, longitude: roundedLongitude,
        country: null, city: null, district: null,
      });

      if (!updatedUser) {
        if (res.headersSent) return;
        return res.status(500).json({ message: 'Failed to update location' });
      }

      res.json(sanitizeCurrentUser(updatedUser));
    } catch (error) {
      console.error('Update location error:', error);
      res.status(500).json({ message: 'Failed to update location' });
    }
  });

  // ===== EMAIL AUTHENTICATION ENDPOINTS =====

  // Get current user's email credential status
  app.get('/api/users/email-credential', authenticateSession, async (req, res) => {
    try {
      const user = (req as any).user;
      const credential = await storage.getUserCredentialByUserId(user.id);

      if (!credential) {
        return res.json({ hasEmail: false });
      }

      // Return credential info without sensitive data
      res.json({
        hasEmail: true,
        email: credential.email,
        emailVerified: credential.emailVerified,
        hasPassword: !!credential.passwordHash,
      });
    } catch (error) {
      console.error('Get email credential error:', error);
      res.status(500).json({ message: 'Failed to fetch email credential' });
    }
  });

  // Link email to anonymous account
  app.post('/api/users/link-email', authenticateSession, linkEmailLimiter, csrfProtection, unlessPaused("registrations"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { email, password, authMethod } = req.body;

      // Validate auth method
      if (!authMethod || !['password', 'magic-link'].includes(authMethod)) {
        return res.status(400).json({ message: 'Invalid authentication method. Must be "password" or "magic-link".' });
      }

      // Validate email format
      if (!email || !validateEmail(email)) {
        return res.status(400).json({ message: 'Invalid email address.' });
      }

      // Check if email already in use
      const existingCredential = await storage.getUserCredentialByEmail(email);
      if (existingCredential) {
        return res.status(400).json({ message: 'Email already in use.' });
      }

      // Check if user already has email linked
      const userCredential = await storage.getUserCredentialByUserId(user.id);
      if (userCredential) {
        return res.status(400).json({ message: 'Email already linked to this account.' });
      }

      let passwordHash = null;

      // If password-based auth, validate and hash password
      if (authMethod === 'password') {
        if (!password) {
          return res.status(400).json({ message: 'Password is required for password-based authentication.' });
        }

        const passwordValidation = validatePasswordStrength(password);
        if (!passwordValidation.isValid) {
          return res.status(400).json({ message: passwordValidation.errors.join(', ') });
        }

        passwordHash = await hashPassword(password);
      }

      // Generate verification token (24-hour expiry)
      const verificationToken = randomBytes(32).toString('hex');
      const verificationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      // Create user credential
      await storage.createUserCredential({
        userId: user.id,
        email,
        passwordHash,
        emailVerified: false,
        verificationToken,
        verificationTokenExpiresAt,
        failedLoginAttempts: 0,
      });

      // Session rotation (L-4): the account is now a credentialed account. Invalidate
      // every existing session — including any token captured while the account was
      // anonymous — and issue a fresh one so a pre-upgrade token can't be replayed.
      await storage.deleteUserSessions(user.id);
      const rotatedSessionToken = randomBytes(32).toString('hex');
      const rotatedExpiresAt = new Date(Date.now() + SESSION_TTL_MS);
      await storage.createAnonymousSession({
        userId: user.id,
        sessionToken: rotatedSessionToken,
        expiresAt: rotatedExpiresAt,
      });
      live.renameSession(user.id, sessionTokenOf(req), rotatedSessionToken);
      endLiveSessions(user.id, { exceptSession: rotatedSessionToken });
      res.cookie('sessionToken', rotatedSessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
        sameSite: 'strict',
        maxAge: SESSION_TTL_MS, // matches the DB session expiry (SESSION_TTL_MS)
        path: '/',
      });

      // Send verification email
      const emailSent = await sendVerificationEmail(email, verificationToken, user.username);
      if (!emailSent) {
        return res.status(500).json({ message: 'Failed to send verification email. Please try again.' });
      }

      res.json({
        message: `Verification email sent to ${email}`,
        authMethod,
      });
    } catch (error) {
      console.error('Link email error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to link email' });
    }
  });

  // Resend verification email
  app.post('/api/users/resend-verification', authenticateSession, linkEmailLimiter, csrfProtection, async (req, res) => {
    try {
      const user = (req as any).user;
      const credential = await storage.getUserCredentialByUserId(user.id);

      if (!credential) {
        return res.status(404).json({ message: 'No email linked to this account.' });
      }

      if (credential.emailVerified) {
        return res.status(400).json({ message: 'Email is already verified.' });
      }

      // Generate new verification token (24-hour expiry)
      const verificationToken = randomBytes(32).toString('hex');
      const verificationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      // Update credential with new token
      await storage.updateUserCredential(credential.userId, {
        verificationToken,
        verificationTokenExpiresAt,
      });

      // Send verification email
      await sendVerificationEmail(credential.email, verificationToken, user.username);

      res.json({ message: 'Verification email sent successfully.' });
    } catch (error) {
      console.error('Resend verification error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to resend verification email' });
    }
  });

  // Verify email
  app.get('/api/users/verify-email/:token', verificationBurstLimiter, apiLimiter, async (req, res) => {
    try {
      const { token } = req.params;
      // Do NOT log any part of the verification token (audit B13).

      // Find credential with this verification token
      const credentials = await db.select().from(userCredentials).where(eq(userCredentials.verificationToken, token));

      if (credentials.length === 0) {
        return res.status(400).json({ message: 'Invalid or expired verification token.' });
      }

      const credential = credentials[0];

      // Check if token expired
      if (!credential.verificationTokenExpiresAt || credential.verificationTokenExpiresAt < new Date()) {
        return res.status(400).json({ message: 'Verification token has expired.' });
      }

      // Verify the email
      await storage.verifyUserEmail(credential.userId);

      // Get user with interests
      const user = await storage.getUser(credential.userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found.' });
      }

      const interests = await storage.getUserInterests(user.id);

      // Send welcome email
      await sendWelcomeEmail(credential.email, user.username);

      res.json({
        message: 'Email verified successfully',
        user: {
          ...sanitizeCurrentUser(user),
          interests
        }
      });
    } catch (error) {
      console.error('Verify email error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to verify email' });
    }
  });

  // Email + Password login
  app.post('/api/auth/login', loginBurstLimiter, userLoginLimit, async (req, res) => {
    try {
      const { email, password } = req.body;

      // Validate input
      if (!email || !validateEmail(email)) {
        return res.status(400).json({ message: 'Invalid email address.' });
      }

      if (!password) {
        return res.status(400).json({ message: 'Password is required.' });
      }

      // Get credential by email
      const credential = await storage.getUserCredentialByEmail(email);

      // Anti-enumeration: always run a bcrypt comparison (against a dummy hash when
      // there's no real one) so response timing doesn't reveal whether the account
      // exists or has a password. Account-specific state (locked, unverified) is
      // disclosed only after a correct password.
      const GENERIC_AUTH_ERROR = 'Invalid email or password.';
      const hashToCompare = credential?.passwordHash ?? DUMMY_PASSWORD_HASH;
      const isValidPassword = await verifyPassword(password, hashToCompare);

      if (!credential || !credential.passwordHash || !isValidPassword) {
        // Only track failed attempts / lockout for real password accounts.
        if (credential?.passwordHash) {
          await storage.incrementFailedLoginAttempts(credential.userId);
          // Don't re-lock (extend) an account that's already locked — otherwise an
          // attacker who knows the email can hold a victim out indefinitely by
          // hammering. Caps the lock at 15 min from the first lockout. (audit B10)
          const alreadyLocked = !!credential.lockedUntil && credential.lockedUntil > new Date();
          if (!alreadyLocked && (credential.failedLoginAttempts || 0) + 1 >= 5) {
            await storage.lockUserAccount(credential.userId, 15); // 15 minutes lockout
          }
        }
        return res.status(400).json({ message: GENERIC_AUTH_ERROR });
      }

      // Password is correct — from here it is safe to disclose account-specific state.

      // Check if account is locked
      if (credential.lockedUntil && credential.lockedUntil > new Date()) {
        const minutesLeft = Math.ceil((credential.lockedUntil.getTime() - Date.now()) / (60 * 1000));
        return res.status(401).json({ message: `Account locked. Try again in ${minutesLeft} minutes.` });
      }

      // Check if email is verified
      if (!credential.emailVerified) {
        return res.status(401).json({ message: 'Email not verified. Please check your email for verification link.' });
      }

      // Reset failed attempts on successful login
      await storage.resetFailedLoginAttempts(credential.userId);

      // Get user
      const user = await storage.getUser(credential.userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found.' });
      }

      const { ban, held } = await getSessionAccess(user.id);
      if (!ban && held && !await getAgeCheck(user.id)) return res.status(403).json(heldResponse);

      // Create session (SESSION_TTL_MS expiry)
      const sessionToken = randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      await storage.createAnonymousSession({
        userId: user.id,
        sessionToken,
        expiresAt,
      });

      // Set httpOnly cookie
      res.cookie('sessionToken', sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
        sameSite: 'strict',
        maxAge: SESSION_TTL_MS, // matches the DB session expiry (SESSION_TTL_MS)
        path: '/',
      });

      // Returning users can resume an assigned check without receiving profile data.
      if (ban) return res.status(403).json({...bannedResponse, reviewSession:true});
      if (held) return res.status(403).json({...heldResponse, reviewSession:true});
      // Get interests
      const interests = await storage.getUserInterests(user.id);

      res.json({
        user: {
          ...sanitizeCurrentUser(user),
          interests
        }
      });

      // Send TriviaBot welcome message
      await sendTriviaBotWelcome(user.id);
    } catch (error) {
      console.error('Login error:', safeDbError(error));
      res.status(500).json({ message: 'Login failed' });
    }
  });

  // Request magic link
  app.post('/api/auth/magic-link', userMagicLinkLimit, async (req, res) => {
    try {
      const { email } = req.body;

      // Validate email
      if (!email || !validateEmail(email)) {
        return res.status(400).json({ message: 'Invalid email address.' });
      }

      // Get credential by email (anti-enumeration: always return success)
      const credential = await storage.getUserCredentialByEmail(email);

      if (credential && credential.emailVerified) {
        // Get user
        const user = await storage.getUser(credential.userId);
        if (user) {
          // Generate magic link token (15-minute expiry)
          const token = randomBytes(32).toString('hex');
          const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

          await storage.createMagicLinkToken({
            userId: user.id,
            token,
            expiresAt,
          });

          // Send magic link email
          await sendMagicLinkEmail(credential.email, token, user.username);
        }
      }

      // Always return success to prevent email enumeration
      res.json({ message: `If an account exists with ${email}, a magic link has been sent.` });
    } catch (error) {
      console.error('Magic link request error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to send magic link' });
    }
  });

  // Authenticate with magic link
  app.get('/api/auth/magic-link/:token', apiLimiter, async (req, res) => {
    try {
      const { token } = req.params;

      // Get and validate magic link token
      const magicToken = await storage.getMagicLinkToken(token);
      if (!magicToken) {
        return res.status(400).json({ message: 'Invalid or expired magic link.' });
      }

      // Mark token as used (atomic single-use guard)
      const claimed = await storage.useMagicLinkToken(token);
      if (!claimed) {
        return res.status(400).json({ message: 'Invalid or expired magic link.' });
      }

      // Get user
      const user = await storage.getUser(magicToken.userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found.' });
      }

      const { ban, held } = await getSessionAccess(user.id);
      if (!ban && held && !await getAgeCheck(user.id)) return res.status(403).json(heldResponse);

      // Create session (SESSION_TTL_MS expiry)
      const sessionToken = randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      await storage.createAnonymousSession({
        userId: user.id,
        sessionToken,
        expiresAt,
      });

      // Set httpOnly cookie
      res.cookie('sessionToken', sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || !!process.env.HTTPS_ENABLED,
        sameSite: 'strict',
        maxAge: SESSION_TTL_MS, // matches the DB session expiry (SESSION_TTL_MS)
        path: '/',
      });

      // Returning users can resume an assigned check without receiving profile data.
      if (ban) return res.status(403).json({...bannedResponse, reviewSession:true});
      if (held) return res.status(403).json({...heldResponse, reviewSession:true});
      // Get interests
      const interests = await storage.getUserInterests(user.id);

      res.json({
        user: {
          ...sanitizeCurrentUser(user),
          interests
        }
      });

      // Send TriviaBot welcome message
      await sendTriviaBotWelcome(user.id);
    } catch (error) {
      console.error('Magic link auth error:', safeDbError(error));
      res.status(500).json({ message: 'Authentication failed' });
    }
  });

  // Request password reset
  app.post('/api/auth/password-reset', userResetLimit, async (req, res) => {
    try {
      const { email } = req.body;

      // Validate email
      if (!email || !validateEmail(email)) {
        return res.status(400).json({ message: 'Invalid email address.' });
      }

      // Get credential (anti-enumeration: always return success)
      const credential = await storage.getUserCredentialByEmail(email);

      if (credential && credential.emailVerified && credential.passwordHash) {
        // Get user
        const user = await storage.getUser(credential.userId);
        if (user) {
          // Generate reset token (1-hour expiry)
          const resetToken = randomBytes(32).toString('hex');
          const resetTokenExpiresAt = new Date(Date.now() + 60 * 60 * 1000);

          await storage.updateUserCredential(user.id, {
            passwordResetToken: resetToken,
            passwordResetTokenExpiresAt: resetTokenExpiresAt,
          });

          // Send password reset email
          await sendPasswordResetEmail(credential.email, resetToken, user.username);
        }
      }

      // Always return success to prevent email enumeration
      res.json({ message: `If an account exists with ${email}, a password reset link has been sent.` });
    } catch (error) {
      console.error('Password reset request error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to send password reset email' });
    }
  });

  // Reset password with token
  app.post('/api/auth/password-reset/:token', resetBurstLimiter, apiLimiter, async (req, res) => {
    try {
      const { token } = req.params;
      const { newPassword } = req.body;

      // Validate password
      const passwordValidation = validatePasswordStrength(newPassword);
      if (!passwordValidation.isValid) {
        return res.status(400).json({ message: passwordValidation.errors.join(', ') });
      }

      // Find credential with this reset token
      const credentials = await db.select().from(userCredentials).where(eq(userCredentials.passwordResetToken, token));

      if (credentials.length === 0) {
        return res.status(400).json({ message: 'Invalid or expired reset token.' });
      }

      const credential = credentials[0];

      // Check if token expired
      if (!credential.passwordResetTokenExpiresAt || credential.passwordResetTokenExpiresAt < new Date()) {
        return res.status(400).json({ message: 'Reset token has expired.' });
      }

      // Hash new password
      const newPasswordHash = await hashPassword(newPassword);

      // Update password and clear reset token
      await storage.updateUserCredential(credential.userId, {
        passwordHash: newPasswordHash,
        passwordResetToken: null,
        passwordResetTokenExpiresAt: null,
      });

      // Reset failed login attempts
      await storage.resetFailedLoginAttempts(credential.userId);

      // Invalidate all existing sessions so a pre-reset token can't be reused.
      await storage.deleteUserSessions(credential.userId);
      endLiveSessions(credential.userId);

      res.json({ message: 'Password reset successfully' });
    } catch (error) {
      console.error('Password reset error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to reset password' });
    }
  });

  // ===== END EMAIL AUTHENTICATION ENDPOINTS =====

  // Update authenticated user's profile (IDOR-safe: no user ID in URL)
  app.patch('/api/users/me', authenticateUser, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      // Security: Use authenticated user's ID only, never trust client-provided IDs

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      // A banned user must not be able to keep editing profile content (a
      // harassment vector) — authenticateUser doesn't enforce bans. GDPR export
      // and account deletion (the other authenticateUser routes) stay allowed. (audit B1)
      if (await hasSafetyHold(user.id)) return res.status(403).json(heldResponse);
      const editBan = await storage.getActiveBan(user.id);
      if (editBan) {
        return res.status(403).json(bannedResponse);
      }

      // Reject Antarctica placeholder coordinates (legacy sentinel values not allowed)
      if (req.body.country === 'Antarctica' || (req.body.latitude === -90 && req.body.longitude === 0)) {
        return res.status(400).json({ message: 'Invalid location. Antarctica coordinates are not allowed. Please use proper GPS coordinates or select "Without Location".' });
      }

      const updateData: any = {};
      if (req.body.username !== undefined) {
        // Validate and sanitize username
        const sanitized = sanitizeUsername(req.body.username);
        if (!validateUsername(sanitized)) {
          return res.status(400).json({ message: 'Invalid username. Must be 3-15 characters, alphanumeric with underscores and hyphens only.' });
        }
        updateData.username = sanitized;
      }
      // Legacy district support
      if (req.body.district !== undefined) {
        if (req.body.district !== null && !BANGLADESH_DISTRICTS.includes(req.body.district)) {
          return res.status(400).json({ message: 'Invalid district' });
        }
        updateData.district = req.body.district;
      }
      const { city, country, latitude, longitude } = req.body;
      const changing = [city, country, latitude, longitude].some(value => value !== undefined);
      const destination = cityKey(country, city);
      if (changing) {
        if ((country != null || city != null) && !destination) {
          return res.status(400).json({ message: 'Select a valid city and country.' });
        }
        const valid = (n: unknown, max: number) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= max;
        if (!destination && (latitude != null || longitude != null) &&
            (!valid(latitude, 90) || !valid(longitude, 180))) {
          return res.status(400).json({ message: 'Provide a valid latitude and longitude together.' });
        }
        const point = destination ? CITY_COORDINATES[city] : { latitude, longitude };
        Object.assign(updateData, {
          country: country ?? null, city: city ?? null, district: null,
          latitude: point.latitude == null ? null : roundCoordinate(point.latitude),
          longitude: point.longitude == null ? null : roundCoordinate(point.longitude),
        });
      }
      if (req.body.ageRange !== undefined) {
        if (req.body.ageRange !== null && !AGE_RANGES.includes(req.body.ageRange as any)) {
          return res.status(400).json({ message: 'Invalid age range. Must be one of: ' + AGE_RANGES.join(', ') });
        }
        updateData.ageRange = req.body.ageRange;
      }
      if (req.body.gender !== undefined) {
        if (req.body.gender !== null && !GENDERS.includes(req.body.gender as any)) {
          return res.status(400).json({ message: 'Invalid gender. Must be one of: ' + GENDERS.join(', ') });
        }
        updateData.gender = req.body.gender;
      }
      if (req.body.bio !== undefined) {
        const sanitizedBio = sanitizeText(req.body.bio, 200);
        if (!validateTextLength(sanitizedBio, 0, 200)) {
          return res.status(400).json({ message: 'Bio must be 200 characters or less.' });
        }
        // A bio that is saved again unchanged keeps the link it already had.
        const bioLinkRefusal = sanitizedBio === user.bio ? null : linkRefusal(user, sanitizedBio);
        if (bioLinkRefusal) return res.status(400).json({ message: bioLinkRefusal });
        updateData.bio = sanitizedBio;
      }
      
      // If no fields to update, return current user
      if (Object.keys(updateData).length === 0) {
        return res.json(sanitizeCurrentUser(user));
      }

      if (typeof updateData.bio === "string" && updateData.bio &&
          await refuseUnsafeText(res,user.id,"bio",updateData.bio)) return;
      const slot = changing ? visits.reserve(destination, user.id) : undefined;
      if (typeof slot === 'string') return cityDenied(res, slot);
      const updatedUser = await saveLocation(res, slot, user.id, updateData);
      if (res.headersSent) return;

      if (!updatedUser) {
        return res.status(500).json({ message: 'Failed to update user' });
      }
      if (typeof updateData.bio === 'string' && updateData.bio) {
        queueContentFlag({ userId: user.id, kind: 'bio', itemId: user.id, text: updateData.bio });
      }

      res.json(sanitizeCurrentUser(updatedUser));
    } catch (error) {
      console.error('Update user error:', error);
      res.status(500).json({ message: 'Failed to update user' });
    }
  });

  // GDPR right to erasure: a user permanently deletes their own account + data.
  app.delete('/api/users/me', authenticateUser, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }
      // "Sign out anyway" on an account with no email deletes it (nobody could
      // sign back in, and its profile used to stay visible). The clients send
      // this guard so that a client which is wrong about the account never
      // deletes one that has an email: the answer here is the server's.
      if (req.query.onlyIfAnonymous === '1' && (await storage.getUserCredentialByUserId(user.id))) {
        return res.status(409).json({ message: 'This account has an email linked, so it was not deleted.', code: 'HAS_EMAIL' });
      }
      await storage.deleteUserCompletely(user.id);
      // The device that asked signs itself out when it has the answer.
      endLiveSessions(user.id, { exceptSession: sessionTokenOf(req) });
      gps.forget(user.id);
      visits.release(user.id);
      res.clearCookie('sessionToken');
      // A copy of reported material is kept for safety review, so this does not say "all data".
      res.json({ message: 'Account deleted. Your profile and your content have been removed.' });
    } catch (error) {
      console.error('Account deletion error:', error);
      res.status(500).json({ message: 'Failed to delete account' });
    }
  });

  // GDPR right of access / portability: a user downloads their own data as JSON.
  app.get('/api/users/me/export', authenticateUser, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }
      const data = await storage.exportUserData(user.id);
      res.setHeader('Content-Disposition', 'attachment; filename="geowhisper-data-export.json"');
      res.json(data);
    } catch (error) {
      console.error('Data export error:', error);
      res.status(500).json({ message: 'Failed to export data' });
    }
  });

  // Private settings are not part of public profiles.
  app.get('/api/users/me/online-status', authenticateSession, apiLimiter, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ showOnlineStatus: (req as any).user.showOnlineStatus });
  });

  app.put('/api/users/me/online-status', authenticateSession, csrfProtection, apiLimiter, async (req, res, next) => {
    try {
      const input = z.object({ showOnlineStatus: z.boolean() }).strict().safeParse(req.body);
      if (!input.success) return res.status(400).json({ message: 'Expected showOnlineStatus to be a boolean' });
      const id = (req as any).user.id;
      const [saved] = await db.update(users).set(input.data).where(eq(users.id, id))
        .returning({ showOnlineStatus: users.showOnlineStatus });
      sessionCache.invalidateUser(id);
      if (!saved) return res.status(404).json({ message: 'User not found' });
      res.json(saved);
    } catch (error) { next(error); }
  });

  app.get('/api/users/me/dm-privacy', authenticateSession, apiLimiter, async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store").json(await getDmPrivacy((req as any).user.id));
    } catch (error) { next(error); }
  });

  app.put('/api/users/me/dm-privacy', authenticateSession, csrfProtection, apiLimiter, async (req, res, next) => {
    try {
      const input = z.object({ allowNewDms: z.boolean() }).strict().safeParse(req.body);
      if (!input.success) return res.status(400).json({ message: 'Expected allowNewDms to be a boolean' });
      res.json(await setDmPrivacy((req as any).user.id, input.data.allowNewDms));
    } catch (error) { next(error); }
  });

  app.post('/api/messages/:messageId/dismiss-prompt', authenticateSession, csrfProtection, apiLimiter, async (req, res, next) => {
    try {
      const id = z.string().uuid().safeParse(req.params.messageId);
      if (!id.success || !(await dismissPrompt((req as any).user.id, id.data))) {
        return res.status(404).json({ message: 'No active check-in for this message' });
      }
      res.json({ dismissed: true });
    } catch (error) { next(error); }
  });

  // Get current authenticated user with interests (for session validation on page load)
  app.get('/api/users/me', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      visits.visit(user); // Best effort, never reject session restoration.
      const userInterests = await storage.getUserInterests(user.id);
      res.json({ ...sanitizeCurrentUser(user), interests: userInterests });
    } catch (error) {
      console.error('Get current user error:', error);
      res.status(500).json({ message: 'Failed to get current user' });
    }
  });

  // Toggle ghost mode (Pro only to enable; always allowed to disable)
  app.post('/api/users/me/ghost-mode', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = ghostModeSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: 'enabled (boolean) required' });
      const { enabled } = parsed.data;
      // Enabling requires Pro access (real Pro OR the free-Pro launch window);
      // disabling is always allowed.
      if (enabled && !hasProAccess(user)) {
        return res.status(403).json({ message: 'Pro required' });
      }
      const updated = await storage.setGhostMode(user.id, enabled);
      res.json({ ghostMode: updated?.ghostMode ?? enabled });
    } catch (error) {
      console.error('Ghost mode toggle error:', error);
      res.status(500).json({ message: 'Failed to update ghost mode' });
    }
  });

  // Redeem Beans to extend Pro (idempotent via idempotencyKey)
  app.post('/api/me/pro/redeem', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = redeemProSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: 'plan (day|month|year) and idempotencyKey required' });
      const updated = await storage.redeemPro(user.id, parsed.data.plan, parsed.data.idempotencyKey);
      if (!updated) return res.status(404).json({ message: 'User not found' });
      res.json({ tier: updated.tier, proExpiresAt: updated.proExpiresAt, beanBalance: updated.beanBalance });
    } catch (error) {
      if (error instanceof InsufficientBeansError) return res.status(402).json({ message: 'Insufficient Beans' });
      console.error('Redeem Pro error:', error);
      res.status(500).json({ message: 'Failed to redeem Pro' });
    }
  });

  // Get active users
  app.get('/api/users/active', authenticateSession, apiLimiter, localAccess, async (req, res) => {
    try {
      const user = (req as any).user;
      const { interests, page: pageParam, limit: limitParam } = req.query;
      const FIXED_RADIUS_KM = 50; // Fixed 50km radius for all location-based matching

      // Pagination parameters with validation
      const page = Math.max(1, parseInt(pageParam as string) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(limitParam as string) || 50));

      // authenticateSession already refreshes last activity.
      const candidates = await storage.getDiscoveryCandidates(user, FIXED_RADIUS_KM);
      const hidden = await getHiddenUserIds(user.id);
      const mine = new Set(await storage.getUserInterests(user.id));
      const wanted = typeof interests === 'string' && interests ? new Set(interests.split(',')) : null;
      const pinned = await storage.getDiscoveryBots();
      const botIds = new Set(pinned.map(entry => entry.bot.id));
      const allowed = (u: { id: string; interests: string[] }) =>
        u.id !== user.id && !hidden.has(u.id) && !botIds.has(u.id) && (!wanted || u.interests.some(i => wanted.has(i)));
      const near = candidates.filter(allowed).map(u => ({ ...u, step: 1 }));

      // Few people nearby: go on with people further away, or here earlier today.
      const nearIds = new Set(near.map(u => u.id));
      const wider = near.length >= DISCOVERY_MIN_PEOPLE ? [] : widen(near.length,
        (await loadAround()).filter(row => allowed(row) && !nearIds.has(row.id)).map(row => {
          const distance = kmBetween(user, row);
          return {
            id: row.id, isRegistered: !!row.is_registered, interests: row.interests,
            isNewcomer: isNewcomer(row.created_ms), distance, step: stepOf(row, user, distance),
          };
        }));

      // Only registered profiles can display badges. Keep badge lookup
      // fail-soft and apply it before pagination, just as on the profile API.
      const badgeMap = await getBadgesForUsers([...near, ...wider.flat()].filter(u => u.isRegistered).map(u => u.id));
      const seed = dailySeed(user.id);
      const ordered = <T extends { id: string; interests: string[]; isNewcomer: boolean }>(people: T[]) =>
        orderPeople(people.map(u => ({
          ...u, matchPercentage: interestMatchFor(mine, u.interests), hasBadge: badgeMap.has(u.id),
        })), seed);
      const ranked = [
        ...mixFirstPage(ordered(near), seed),
        // A widened list is one page at most: never a directory of everyone.
        ...wider.flatMap(ordered).slice(0, Math.max(0, FIRST_PAGE_PEOPLE - near.length)),
      ];

      // Keep the two pinned bots even when an interest filter is active.
      const bots = new Map<string, User>();
      for (const [position, type] of ['triviabot', 'supportbot'].entries()) {
        const entry = pinned.find(b => b.type === type);
        if (!entry) continue;
        const { bot, interests: botInterests } = entry;
        bots.set(bot.id, bot);
        ranked.splice(position, 0, {
          id: bot.id, interests: botInterests, isRegistered: !!bot.isRegistered, distance: null,
          isNewcomer: false, hasBadge: false, step: 1,
          matchPercentage: !botInterests.length && !mine.size
            ? 100 : interestMatchFor(mine, botInterests),
        });
      }

      // Calculate pagination metadata
      const total = ranked.length;
      const totalPages = Math.ceil(total / limit);
      const offset = (page - 1) * limit;
      const slice = ranked.slice(offset, offset + limit);
      const profiles = await storage.getDiscoveryProfiles(slice.map(u => u.id).filter(id => !bots.has(id)));
      const byId = new Map(profiles.map(profile => [profile.id, profile]));
      const sanitizedUsers = slice.flatMap(u => {
        const profile = bots.get(u.id) ?? byId.get(u.id);
        if (!profile) return []; // Deleted or went into ghost mode during this request.
        const badges = badgeMap.get(u.id);
        const band = distanceBand(u.distance);
        const around = u.step > 1;
        const shown = sanitizeUserData(profile);
        return [{
          ...shown,
          // Being listed here must not tell when someone was last in the app.
          lastActive: around ? null : shown.lastActive,
          section: around ? 'around' : 'nearby',
          matchPercentage: u.matchPercentage,
          distanceBand: band,
          distance: bandDistance(band),
          interests: u.interests,
          primaryBadge: badges?.primaryBadge ?? null,
          badgeCount: badges?.badgeCount ?? 0,
        }];
      });

      res.json({
        users: sanitizedUsers,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNext: page < totalPages,
          hasPrev: page > 1
        }
      });
    } catch (error) {
      console.error('Get active users error:', error);
      res.status(500).json({ message: 'Failed to get active users' });
    }
  });

  // Get smart matches based on interest scoring (50km radius)
  app.get('/api/matches', authenticateSession, apiLimiter, localAccess, async (req, res) => {
    try {
      const user = (req as any).user;
      const { limit = 50 } = req.query;
      const FIXED_RADIUS_KM = 50; // Fixed 50km radius for all location-based matching
      
      // Update user's last active time
      await storage.updateUserLastActive(user.id, user.lastActive);
      
      // Check if user has location
      if (user.latitude === null || user.latitude === undefined || user.longitude === null || user.longitude === undefined) {
        return res.status(400).json({ 
          message: 'Location required for matches. Please enable location sharing.' 
        });
      }
      
      // Get user's interests for scoring
      const userInterests = await storage.getUserInterests(user.id);
      
      // Get match candidates within radius (excludes self and ignored users)
      const candidates = await storage.getMatchCandidates(
        user.id,
        user.latitude,
        user.longitude,
        FIXED_RADIUS_KM
      );
      
      // Score and rank matches with gender and age preferences
      const matches = scoreAndRankMatches(
        userInterests,
        user.gender,
        user.ageRange,
        candidates,
        Number(limit)
      );
      
      // Sanitize user data in matches
      const sanitizedMatches = matches.map((match: any) => ({
        ...sanitizeUserData(match),
        distanceBand: distanceBand(match.distance),
        distance: bandDistance(distanceBand(match.distance)),
        interests: match.interests,
        matchScore: match.matchScore,
        matchPercentage: match.matchPercentage
      }));
      
      res.json({
        matches: sanitizedMatches,
        total: sanitizedMatches.length,
        radiusKm: FIXED_RADIUS_KM,
        userInterests
      });
    } catch (error) {
      console.error('Get matches error:', error);
      res.status(500).json({ message: 'Failed to get matches' });
    }
  });

  // Get ignored users list - MUST be before /api/users/:id to avoid route conflicts
  app.get('/api/users/ignored', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const ignoredUsers = await storage.getIgnoredProfiles(user.id);
      res.set('Cache-Control', 'private, no-store');
      res.json({ ignoredUserIds: ignoredUsers.map(profile => profile.id), ignoredUsers });
    } catch (error) {
      console.error('Get ignored users error:', error);
      res.status(500).json({ message: 'Failed to get ignored users' });
    }
  });

  // Get user by ID (for chat window) - MUST be after /api/users/active to avoid route conflicts
  app.get('/api/users/:id', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const user = await storage.getUser(id);
      
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }
      
      // Disable caching for user data to ensure fresh profile information
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      
      // Don't send sensitive data
      const badgeSet = (await getBadgesForUsers([id])).get(id) ?? NO_BADGES;
      res.json({
        ...sanitizeUserData(user),
        badges: badgeSet.badges,
        primaryBadge: badgeSet.primaryBadge,
        badgeCount: badgeSet.badgeCount,
      });
    } catch (error) {
      console.error('Get user error:', error);
      res.status(500).json({ message: 'Failed to get user' });
    }
  });

  // Get user interests by ID
  app.get('/api/users/:id/interests', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const interests = await storage.getUserInterests(id);
      
      // Disable caching for user interests to ensure fresh data
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      
      res.json(interests);
    } catch (error) {
      console.error('Get user interests error:', error);
      res.status(500).json({ message: 'Failed to get user interests' });
    }
  });

  // The person card for the app's chat window: what the Discover card shows
  // about this person, for this viewer. Nothing Discover would not show.
  app.get('/api/users/:id/card', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const viewer = (req as any).user;
      const { id } = req.params;
      const notFound = () => res.status(404).json({ message: 'User not found' });
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return notFound();
      const person = await storage.getUser(id);
      // Ignored in either direction: as invisible here as everywhere else.
      if (!person || (await getHiddenUserIds(viewer.id)).has(id)) return notFound();

      const [theirs, mine, badgeMap] = await Promise.all([
        storage.getUserInterests(id),
        storage.getUserInterests(viewer.id),
        person.isRegistered ? getBadgesForUsers([id]) : Promise.resolve(new Map()),
      ]);
      const interests = uniqueInterests(theirs);
      const badges = badgeMap.get(id);
      const band = distanceBand(cardDistanceKm(viewer, person));
      res.set('Cache-Control', 'private, no-store');
      res.json({
        ...sanitizeUserData(person),
        interests,
        // The ones this viewer has too, so the app can say "you both like …".
        sharedInterests: interests.filter(interest => mine.includes(interest)),
        matchPercentage: interestMatchFor(new Set(mine), interests),
        distanceBand: band,
        distance: bandDistance(band),
        primaryBadge: badges?.primaryBadge ?? null,
        badgeCount: badges?.badgeCount ?? 0,
      });
    } catch (error) {
      console.error('Get person card error:', describeDbError(error));
      res.status(500).json({ message: 'Failed to get user' });
    }
  });

  // Create post
  app.post('/api/posts', authenticateSession, csrfProtection, postLimiter, unlessPaused("posts"), localAccess, async (req, res) => {
    try {
      const { content } = req.body;
      const user = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      if (!content || typeof content !== 'string') {
        return res.status(400).json({ message: 'Content is required' });
      }

      // A restricted account cannot reach strangers, and a post reaches everyone nearby.
      if (await storage.getActiveRestriction(user.id)) {
        return res.status(403).json({ message: RESTRICTED_MESSAGE });
      }

      // Sanitize content
      const sanitizedContent = sanitizeText(content, 200);

      if (!validateTextLength(sanitizedContent, 1, 200)) {
        return res.status(400).json({ message: 'Content must be between 1 and 200 characters' });
      }

      // Legacy mobile clients omit this field. Never accept client coordinates.
      const expected = req.body.expectedLocationVersion;
      const conflict = () => {
        sessionCache.invalidateUser(user.id);
        return res.status(409).json({
          code: "LOCATION_CHANGED", message: "Your location changed. Check the destination before posting again.",
        });
      };
      // Catch stale tabs before spending a new account's limited posting budget.
      if (expected !== undefined && expected !== locationVersion(user)) {
        const current = await storage.getUser(user.id);
        if (!current || locationVersion(current) !== expected) return conflict();
      }

      const postLinkRefusal = linkRefusal(user, sanitizedContent);
      if (postLinkRefusal) return res.status(400).json({ message: postLinkRefusal });

      // First-day rule: a lower post cap than postLimiter's 10.
      if (isNewAccount(user)) {
        const retryAt = await storage.consumeLimit(`newpost:${user.id}`, NEW_ACCOUNT_POSTS_PER_15_MIN, 15 * 60 * 1000);
        if (retryAt) return rateLimitResponse(res, "NEW_POST_LIMIT",
          `New accounts can post ${NEW_ACCOUNT_POSTS_PER_15_MIN} times every 15 minutes.`, retryAt);
      }

      if (await refuseUnsafeText(res,user.id,"post",sanitizedContent)) return;
      const post = await storage.publishPost(user.id, sanitizedContent, expected);
      if (!post) return conflict();
      queueContentFlag({ userId: user.id, kind: 'post', itemId: post.id, text: post.content, createdAt: post.createdAt ?? undefined });

      // Strip the post's own latitude/longitude before it goes back to the client
      // (sanitizePostData also sanitizes the embedded author). Clients only ever
      // see the server-computed `distance`, never raw coordinates.
      res.json(sanitizePostData({ ...post, author: user }));
    } catch (error) {
      console.error('Create post error:', error);
      res.status(500).json({ message: 'Failed to create post' });
    }
  });

  // Get local posts (fixed 50km radius - GPS or spoofed coordinates)
  app.get('/api/posts/local', authenticateSession, apiLimiter, localAccess, async (req, res) => {
    try {
      const user = (req as any).user;
      const limit = feedPageSize(req.query.limit);

      // Privacy-safe logging: Only log boolean flags, never usernames with location
      const hasGPS = user.latitude !== null && user.latitude !== undefined &&
                     user.longitude !== null && user.longitude !== undefined;
      const hasCity = user.country !== null && user.country !== undefined &&
                      user.city !== null && user.city !== undefined;

      // Debug logging - development only
      if (process.env.NODE_ENV === 'development') {
        console.log(`[Local Posts] Request: GPS=${hasGPS}, City=${hasCity}`);
      }

      // Return posts using city/country or GPS radius
      const allPosts = await storage.getLocalPosts(
        user.latitude !== null && user.latitude !== undefined ? user.latitude : undefined,
        user.longitude !== null && user.longitude !== undefined ? user.longitude : undefined,
        50, // Fixed 50km radius
        Number(limit),
        user.country !== null && user.country !== undefined ? user.country : undefined,
        user.city !== null && user.city !== undefined ? user.city : undefined
      );

      if (process.env.NODE_ENV === 'development') {
        console.log(`[Local Posts] Retrieved ${allPosts.length} posts`);
      }

      // Filter out posts from users who ignored me AND users I have ignored (mutual)
      const hiddenUserIds = await getHiddenUserIds(user.id);
      const posts = allPosts.filter(post => !hiddenUserIds.has(post.userId));

      if (process.env.NODE_ENV === 'development') {
        console.log(`[Local Posts] Returning ${posts.length} posts after filtering (hidden: ${hiddenUserIds.size} users)`);
      }

      // One batched lookup for the whole page — never one query per post.
      const likedPostIds = await storage.getLikedPostIds(user.id, posts.map(p => p.id));

      // Sanitize author data + strip the post's own raw coordinates
      const sanitizedPosts = posts.map(post => withLikeState(post, likedPostIds));

      res.json(sanitizedPosts);
    } catch (error: any) {
      // Production-safe error logging with full details
      console.error('[Local Posts ERROR]', {
        user: (req as any).user?.username,
        error: error.message,
        code: error.code,
        stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
      });

      // Check for PostGIS-specific errors
      if (error.message?.includes('ST_DWithin') || error.message?.includes('postgis')) {
        console.error('[Local Posts ERROR] PostGIS extension may not be enabled in database!');
        console.error('[Local Posts ERROR] Run: CREATE EXTENSION IF NOT EXISTS postgis;');
      }

      res.status(500).json({ message: 'Failed to get local posts' });
    }
  });

  // Delete post (only own posts)
  app.delete('/api/posts/:id', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const user = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      const deleted = await storage.deletePost(id, user.id);
      
      if (!deleted) {
        return res.status(404).json({ message: 'Post not found or not authorized to delete' });
      }
      
      res.json({ success: true });
    } catch (error) {
      console.error('Delete post error:', error);
      res.status(500).json({ message: 'Failed to delete post' });
    }
  });

  // Get comments for a post.
  // This is the route the WEB feed reads comments through, so it carries the same
  // visibility rules as GET /api/posts/:id: you cannot read the comments on a post
  // you cannot see, and an ignored user's comments are never returned.
  app.get('/api/posts/:postId/comments', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const { postId } = req.params;
      const user = (req as any).user;

      // A non-uuid id would reach Postgres as a malformed uuid literal (22P02)
      // and surface as a 500. It cannot name a post — 404 it up front.
      if (!POST_ID_RE.test(postId)) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const post = await storage.getPostById(postId);
      if (!post) {
        return res.status(404).json({ message: 'Post not found' });
      }

      // Hidden post → hidden thread. 404 (never 403 — that would confirm it exists).
      const hiddenUserIds = await getHiddenUserIds(user.id);
      if (hiddenUserIds.has(post.userId)) {
        return res.status(404).json({ message: 'Post not found' });
      }

      // The same mutual-ignore rule applies to the comment authors — an ignored
      // user's comments must not be readable just because the post is.
      const allComments = await storage.getPostComments(postId);
      const comments = allComments.filter((comment: any) => !hiddenUserIds.has(comment.userId));

      // Sanitize author data in each comment
      const sanitizedComments = comments.map((comment: any) => ({
        ...comment,
        author: sanitizeUserData(comment.author)
      }));

      res.json(sanitizedComments);
    } catch (error) {
      console.error('Get post comments error:', error);
      res.status(500).json({ message: 'Failed to get comments' });
    }
  });

  // Create a comment on a post
  app.post('/api/posts/:postId/comments', authenticateSession, csrfProtection, commentLimiter, unlessPaused("comments"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { postId } = req.params;
      const { content } = req.body;

      if (await storage.getActiveRestriction(user.id)) {
        return res.status(403).json({ message: RESTRICTED_MESSAGE });
      }

      // Validate content
      if (!content || typeof content !== 'string') {
        return res.status(400).json({ message: 'Comment content is required' });
      }

      const trimmedContent = content.trim();
      if (trimmedContent.length === 0) {
        return res.status(400).json({ message: 'Comment content cannot be empty' });
      }

      if (trimmedContent.length > 500) {
        return res.status(400).json({ message: 'Comment content cannot exceed 500 characters' });
      }

      const commentLinkRefusal = linkRefusal(user, trimmedContent);
      if (commentLinkRefusal) return res.status(400).json({ message: commentLinkRefusal });

      // Same visibility gate as the read path: a non-uuid id can't name a post
      // (and would 500 as a malformed uuid literal), and a post hidden by an
      // ignore in EITHER direction 404s — you cannot comment on a post you
      // cannot see. This used to be a one-directional check that answered 403,
      // which both let you write into a thread you had blocked yourself out of
      // and confirmed the post existed to a user the author had blocked.
      if (!POST_ID_RE.test(postId)) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const post = await storage.getPostById(postId);
      if (!post) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const hiddenUserIds = await getHiddenUserIds(user.id);
      if (hiddenUserIds.has(post.userId)) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const sanitizedContent = sanitizeText(trimmedContent, 500);

      if (await refuseUnsafeText(res,user.id,"comment",sanitizedContent)) return;
      const newComment = await storage.createPostComment({
        postId,
        userId: user.id,
        content: sanitizedContent
      });
      queueContentFlag({ userId: user.id, kind: 'comment', itemId: newComment.id, text: newComment.content, createdAt: newComment.createdAt ?? undefined });

      // Fetch the comment with author data
      const comments = await storage.getPostComments(postId);
      const commentWithAuthor = comments.find(c => c.id === newComment.id);

      if (commentWithAuthor) {
        res.status(201).json({
          ...commentWithAuthor,
          author: sanitizeUserData(commentWithAuthor.author)
        });
      } else {
        res.status(201).json(newComment);
      }
    } catch (error) {
      console.error('Create comment error:', error);
      res.status(500).json({ message: 'Failed to create comment' });
    }
  });

  // Delete a comment
  app.delete('/api/posts/:postId/comments/:commentId', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const { commentId } = req.params;

      const deleted = await storage.deletePostComment(commentId, user.id);

      if (!deleted) {
        return res.status(404).json({ message: 'Comment not found or not authorized to delete' });
      }

      res.json({ success: true });
    } catch (error) {
      console.error('Delete comment error:', error);
      res.status(500).json({ message: 'Failed to delete comment' });
    }
  });

  // Get global posts
  app.get('/api/posts/global', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const limit = feedPageSize(req.query.limit);
      
      // Only return posts from users WITHOUT location access
      const allPosts = await storage.getGlobalPosts(Number(limit), true);
      
      // Filter out posts from users who ignored me AND users I have ignored (mutual)
      const hiddenUserIds = await getHiddenUserIds(user.id);
      const posts = allPosts.filter(post => !hiddenUserIds.has(post.userId));

      // One batched lookup for the whole page — never one query per post.
      const likedPostIds = await storage.getLikedPostIds(user.id, posts.map(p => p.id));

      // Sanitize author data + strip the post's own raw coordinates
      const sanitizedPosts = posts.map(post => withLikeState(post, likedPostIds));

      res.json(sanitizedPosts);
    } catch (error) {
      console.error('Get global posts error:', error);
      res.status(500).json({ message: 'Failed to get global posts' });
    }
  });

  // Get a single post with its author and comments (mobile post-details screen).
  // NOTE: must stay registered AFTER the literal '/api/posts/local' and
  // '/api/posts/global' routes — Express matches in order, and ':id' would
  // otherwise swallow them and 404 the feed.
  app.get('/api/posts/:id', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const user = (req as any).user;

      // A non-UUID id would reach Postgres as a malformed uuid literal (22P02)
      // and surface as a 500. It simply cannot name a post — 404 it up front.
      if (!POST_ID_RE.test(id)) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const post = await storage.getPostById(id);
      if (!post) {
        return res.status(404).json({ message: 'Post not found' });
      }

      // Mirror the feed's mutual-ignore filtering so an ignored user's post
      // can't be reached by deep-linking straight to its id.
      const hiddenUserIds = await getHiddenUserIds(user.id);
      if (hiddenUserIds.has(post.userId)) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const author = await storage.getUser(post.userId);
      if (!author) {
        return res.status(404).json({ message: 'Post not found' });
      }

      // The same mutual-ignore rule applies to the comment authors — an ignored
      // user's comments must not be readable just because the post is.
      const allComments = await storage.getPostComments(id);
      const comments = allComments.filter((comment: any) => !hiddenUserIds.has(comment.userId));

      const likedPostIds = await storage.getLikedPostIds(user.id, [post.id]);

      res.json({
        post: withLikeState({ ...post, author }, likedPostIds),
        comments: comments.map((comment: any) => ({
          ...comment,
          author: sanitizeUserData(comment.author),
        })),
      });
    } catch (error) {
      console.error('Get post error:', error);
      res.status(500).json({ message: 'Failed to get post' });
    }
  });

  // Load a post only if the caller is allowed to see it. A post hidden by a
  // mutual ignore (either direction) is indistinguishable from a missing one —
  // you cannot interact with content you cannot see, so it 404s rather than 403s.
  // Returns null when the id is not a uuid, the post does not exist, or it is hidden.
  async function loadVisiblePost(postId: string, viewerId: string) {
    // A non-UUID id would reach Postgres as a malformed uuid literal (22P02).
    if (!POST_ID_RE.test(postId)) return null;

    const post = await storage.getPostById(postId);
    if (!post) return null;

    const hiddenUserIds = await getHiddenUserIds(viewerId);
    if (hiddenUserIds.has(post.userId)) return null;

    return post;
  }

  // Like a post (idempotent toggle-on — the mobile heart's POST).
  // Anonymous sessions may like, exactly as they may post and comment.
  app.post('/api/posts/:id/like', authenticateSession, csrfProtection, likeLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const user = (req as any).user;

      const post = await loadVisiblePost(id, user.id);
      if (!post) {
        return res.status(404).json({ message: 'Post not found' });
      }

      // `inserted` is true only when a like row was actually created; a repeat
      // like is a no-op and must not move the counter or re-notify.
      let inserted: boolean;
      let likeCount: number;
      try {
        ({ liked: inserted, likeCount } = await storage.likePost(id, user.id));
      } catch (likeError: any) {
        // The post can be deleted between `loadVisiblePost` and the insert, and
        // the post_likes FK then fails (SQLSTATE 23503). A post that vanished
        // under us is a 404, not a server fault. (Drizzle may hand the pg error
        // back wrapped, so check the cause too.)
        if (likeError?.code === '23503' || likeError?.cause?.code === '23503') {
          return res.status(404).json({ message: 'Post not found' });
        }
        throw likeError;
      }

      if (inserted && post.userId !== user.id) {
        // Fire-and-forget: a push must never delay the like response, and a push
        // failure must never fail the like. The call is still issued here, inside
        // the handler — only its completion is not awaited.
        try {
          const { sendPostLikeNotification } = await import('./notificationService');
          void Promise.resolve(sendPostLikeNotification(post.userId, id)).catch((notifError) => {
            console.error('Failed to send post like notification:', notifError);
          });
        } catch (notifError) {
          console.error('Failed to send post like notification:', notifError);
        }
      }

      res.json({ likeCount, liked: true });
    } catch (error) {
      console.error('Like post error:', error);
      res.status(500).json({ message: 'Failed to like post' });
    }
  });

  // Unlike a post (idempotent toggle-off). Never notifies.
  app.delete('/api/posts/:id/like', authenticateSession, csrfProtection, likeLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const user = (req as any).user;

      const post = await loadVisiblePost(id, user.id);
      if (!post) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const { likeCount } = await storage.unlikePost(id, user.id);

      res.json({ likeCount, liked: false });
    } catch (error) {
      console.error('Unlike post error:', error);
      res.status(500).json({ message: 'Failed to unlike post' });
    }
  });

  // Only show the pause indicator to someone the other account has contacted.
  app.get("/api/messages/:userId/contact", authenticateSession, apiLimiter, async (req, res, next) => {
    try {
      const peer = req.params.userId;
      const me = (req as any).user.id;
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(peer)) return res.sendStatus(404);
      const paused = await storage.hasEverMessaged(peer, me) && await contactPaused(peer);
      res.set("Cache-Control", "no-store").json({ paused });
    } catch (error) { next(error); }
  });

  // Get conversation with user
  app.get('/api/messages/:userId', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const { userId } = req.params;
      const currentUser = (req as any).user;
      
      const messages = await storage.getConversation(currentUser.id, userId);
      
      // Mark messages as read
      if (await storage.markMessagesAsRead(userId, currentUser.id) > 0) notifyRead(userId, currentUser.id);
      
      res.set('Cache-Control', 'no-store').json(await recipientMessages(await withReplyPreviews(messages), currentUser.id, userId));
    } catch (error) {
      console.error('Get conversation error:', error);
      res.status(500).json({ message: 'Failed to get conversation' });
    }
  });

  // Send a message (REST API for mobile app - mirrors WebSocket sendMessage functionality)
  app.post('/api/messages', authenticateSession, csrfProtection, messageLimiter, async (req, res) => {
    try {
      const { receiverId, content, replyToId } = req.body;
      const user = (req as any).user;

      // Explicit authorization validation
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      // Validate receiverId
      if (!receiverId || typeof receiverId !== 'string') {
        return res.status(400).json({ message: 'Receiver ID is required' });
      }

      // Validate message content
      if (!content || typeof content !== 'string') {
        return res.status(400).json({ message: 'Message content is required' });
      }

      // Validate content length (max 5000 characters)
      if (content.length > 5000) {
        return res.status(400).json({ message: 'Message too long (max 5000 characters)' });
      }

      if (content.trim().length === 0) {
        return res.status(400).json({ message: 'Message cannot be empty' });
      }

      // Check if receiver exists
      const receiver = await storage.getUser(receiverId);
      if (!receiver) {
        return res.status(404).json({ message: 'Receiver not found' });
      }

      const checkedContent = sanitizeText(content, 5000);
      if (await refuseUnsafeText(res,user.id,"text",checkedContent,receiverId)) return;

      // Check if receiver is a bot - handle bot messages specially
      const isBotMessage = await storage.isBotUser(receiverId);
      if (isBotMessage) {
        const sanitizedContent = checkedContent;

        // Save user's message to the bot first
        const userMessage = await storage.createMessage({
          senderId: user.id,
          receiverId,
          content: sanitizedContent
        });

        showOnOwnDevices(user, userMessage, { exceptDevice: appDevice(sessionTokenOf(req)) });

        // Route to appropriate bot handler based on bot type
        const botType = await storage.getBotType(receiverId);
        if (botType === 'triviabot') {
          await handleTriviaBotMessage(user.id, content, user);
        } else if (botType === 'supportbot') {
          await handleSupportBotMessage(user.id, content, user);
        }

        // Return the user's message
        return res.json(userMessage);
      }

      // Same per-recipient cap as the WebSocket path (audit B4): without it the
      // HTTP route allowed 30/min to one person, each a push when offline.
      if (!(await withinConversationLimit(user.id, receiverId))) {
        logSecurityEvent({
          event: SecurityEvent.RATE_LIMIT_EXCEEDED,
          userId: user.id,
          ipAddress: (req as any).hashedIp,
          additionalData: { method: 'http_conversation' }
        });
        return res.status(429).json({ message: CONVERSATION_LIMIT_MESSAGE });
      }

      // Moderation restriction — neutral error, same wording as the ignore path (don't leak which).
      if (!(await canSendUnderRestriction(user.id, receiverId))) {
        return res.status(403).json({ message: 'Unable to send message to this user' });
      }

      const refusal = await dmRefusal(user.id, receiverId);
      if (refusal) return res.status(refusal.status).json({ message: refusal.message });

      // Last check before saving: it uses up the sender's daily allowance.
      const outreach = await checkOutreach(user, receiverId, content);
      if (outreach.refusal) {
        return res.status(outreach.refusal.status).json({ message: outreach.refusal.message });
      }

      const sanitizedContent = checkedContent;

      // Create the message
      const newMessage = await storage.createMessage({
        senderId: user.id,
        receiverId,
        content: sanitizedContent,
        // Kept only when it names a message between these two people.
        replyToId: await resolveReplyTarget(user.id, receiverId, replyToId),
      });
      const [quotedMessage] = await withReplyPreviews([newMessage]);
      queueMessageFlag({ userId: user.id, receiverId, kind: 'text', itemId: newMessage.id, text: newMessage.content, createdAt: newMessage.createdAt ?? undefined, categories: outreach.categories });

      // Send to receiver via WebSocket if online
      if (isUserOnline(receiverId)) {
        sendToUser(receiverId, {
          type: 'newMessage',
          message: {
            ...(await recipientMessages([quotedMessage], receiverId, user.id))[0],
            sender: sanitizeUserData(user)
          }
        });
      }
      // The app that sent it has the answer to this request.
      showOnOwnDevices(user, quotedMessage, { exceptDevice: appDevice(sessionTokenOf(req)) });
      if (receiverWantsPush(receiverId)) {
        // No open connection, or the app is not on screen: push as well.
        try {
          const { sendMessageNotification } = await import('./notificationService');
          await sendMessageNotification(
            receiverId,
            user.username,
            sanitizedContent,
            user.id
          );
        } catch (notifError) {
          console.error('Failed to send push notification:', notifError);
          // Don't fail the message send if notification fails
        }
      }

      // Return the created message
      res.json(quotedMessage);
    } catch (error) {
      console.error('Send message error:', error);
      res.status(500).json({ message: 'Failed to send message' });
    }
  });

  // Mark messages as read for a conversation
  app.post('/api/messages/:userId/read', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { userId } = req.params;
      const currentUser = (req as any).user;

      // Explicit authorization validation
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      if (await storage.markMessagesAsRead(userId, currentUser.id) > 0) notifyRead(userId, currentUser.id);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Mark messages as read error:', error);
      res.status(500).json({ message: 'Failed to mark messages as read' });
    }
  });

  // Mark a specific message as read
  app.put('/api/messages/:messageId/read', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { messageId } = req.params;
      const currentUser = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      const senderId = await storage.markMessageAsRead(messageId, currentUser.id);
      if (senderId) notifyRead(senderId, currentUser.id);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Mark message as read error:', error);
      res.status(500).json({ message: 'Failed to mark message as read' });
    }
  });

  // Delete conversation (all messages between two users)
  app.delete('/api/conversations/:userId', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { userId } = req.params;
      const currentUser = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      await storage.deleteConversation(currentUser.id, userId);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Delete conversation error:', error);
      res.status(500).json({ message: 'Failed to delete conversation' });
    }
  });

  // Ignore a user
  app.post('/api/users/ignore', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { userId } = req.body;
      const currentUser = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      await storage.ignoreUser(currentUser.id, userId);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Ignore user error:', error);
      res.status(500).json({ message: 'Failed to ignore user' });
    }
  });

  // Add user to favorites
  app.post('/api/users/favorites', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { userId } = req.body;
      const currentUser = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      // Validate userId is provided
      if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ message: 'User ID is required' });
      }

      // Prevent favoriting yourself
      if (userId === currentUser.id) {
        return res.status(400).json({ message: 'You cannot add yourself to favorites' });
      }

      // Verify target user exists
      const targetUser = await storage.getUser(userId);
      if (!targetUser) {
        return res.status(404).json({ message: 'User not found' });
      }

      await storage.addToFavorites(currentUser.id, userId);

      res.json({ success: true });
    } catch (error) {
      console.error('Add to favorites error:', error);

      // Handle specific error for favorites limit
      if (error instanceof Error && error.message.includes('maximum limit')) {
        return res.status(400).json({ message: error.message });
      }

      res.status(500).json({ message: 'Failed to add to favorites' });
    }
  });

  // Remove user from favorites
  app.delete('/api/users/favorites/:userId', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { userId } = req.params;
      const currentUser = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      // Validate userId is provided
      if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ message: 'User ID is required' });
      }

      await storage.removeFromFavorites(currentUser.id, userId);

      res.json({ success: true });
    } catch (error) {
      console.error('Remove from favorites error:', error);
      res.status(500).json({ message: 'Failed to remove from favorites' });
    }
  });

  // Register device token for push notifications
  app.post('/api/notifications/register', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const currentUser = (req as any).user;

      // Explicit authorization validation - defense in depth
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      const { fcmToken, platform, deviceInfo } = req.body;

      if (!fcmToken || !platform) {
        return res.status(400).json({ message: 'FCM token and platform are required' });
      }

      if (platform !== 'android' && platform !== 'ios' && platform !== 'web') {
        return res.status(400).json({ message: 'Platform must be android, ios, or web' });
      }

      // Import notification service dynamically to avoid circular dependencies
      const { registerDeviceToken } = await import('./notificationService');

      await registerDeviceToken(currentUser.id, fcmToken, platform, deviceInfo);

      res.json({ success: true, message: 'Device token registered successfully' });
    } catch (error) {
      console.error('Register device token error:', error);
      res.status(500).json({ message: 'Failed to register device token' });
    }
  });

  // Unregister (deactivate) a device token — used on opt-out and logout.
  // Platform-agnostic: web uses it now; mobile can adopt it for logout cleanup.
  app.post('/api/notifications/unregister', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const currentUser = (req as any).user;
      if (!currentUser || !currentUser.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      const { fcmToken } = req.body;
      if (!fcmToken) {
        return res.status(400).json({ message: 'FCM token is required' });
      }

      // Import notification service dynamically to avoid circular dependencies
      const { unregisterDeviceToken } = await import('./notificationService');
      await unregisterDeviceToken(fcmToken, currentUser.id);

      res.json({ success: true, message: 'Device token unregistered successfully' });
    } catch (error) {
      console.error('Unregister device token error:', error);
      res.status(500).json({ message: 'Failed to unregister device token' });
    }
  });

  // Get all conversations
  app.get('/api/conversations', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;

      const conversations = await storage.getConversations(user.id);

      // Sanitize other user data in conversations
      const sanitizedConversations = conversations.map((conv: any) => ({
        ...conv,
        otherUser: sanitizeUserData(conv.otherUser)
      }));

      res.json(sanitizedConversations);
    } catch (error) {
      console.error('Get conversations error:', error);
      res.status(500).json({ message: 'Failed to get conversations' });
    }
  });

  // Create conversation
  app.post('/api/conversations', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { recipientId } = req.body;
      const userId = (req as any).user.id;
      
      if (!recipientId) {
        return res.status(400).json({ message: 'Recipient ID is required' });
      }
      
      if (!z.string().uuid().safeParse(recipientId).success) {
        return res.status(400).json({ message: "Invalid recipient ID" });
      }
      if (!(await storage.isBotUser(recipientId))) {
        const refusal = await dmRefusal(userId, recipientId);
        if (refusal) return res.status(refusal.status).json({ message: refusal.message });
      }
      
      // Check if conversation already exists
      const exists = await storage.hasConversation(userId, recipientId);

      res.json({
        id: recipientId,
        exists,
      });
    } catch (error) {
      console.error('Create conversation error:', error);
      res.status(500).json({ message: 'Failed to create conversation' });
    }
  });

  app.get("/api/support", authenticateSession, apiLimiter, async (_req, res, next) => {
    try {
      const [bot, entries] = await Promise.all([storage.getBotUser("supportbot"), storage.getAllFaqEntries()]);
      res.json({
        botId: bot?.id,
        faqs: entries.filter(entry => entry.isActive).map(({ question, answer }) => ({ question, answer })),
      });
    } catch (error) { next(error); }
  });

  // Get unread message count
  app.get('/api/messages/unread/count', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      
      const count = await storage.getUnreadMessageCount(user.id);
      
      res.json({ count });
    } catch (error) {
      console.error('Get unread count error:', error);
      res.status(500).json({ message: 'Failed to get unread count' });
    }
  });

  // Ignore user
  app.post('/api/users/:userId/ignore', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const { userId: targetUserId } = req.params;
      
      if (user.id === targetUserId) {
        return res.status(400).json({ message: 'Cannot ignore yourself' });
      }
      
      await storage.ignoreUser(user.id, targetUserId);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Ignore user error:', error);
      res.status(500).json({ message: 'Failed to ignore user' });
    }
  });

  // Unignore user
  app.delete('/api/users/:userId/ignore', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const { userId: targetUserId } = req.params;
      
      await storage.unignoreUser(user.id, targetUserId);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Unignore user error:', error);
      res.status(500).json({ message: 'Failed to unignore user' });
    }
  });

  // Submit rating
  app.post('/api/ratings', authenticateSession, csrfProtection, ratingLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const clientIp = req.ip || 'unknown';
      // Hash IP address for privacy (GDPR compliance)
      const hashedIp = await hashIpAddress(clientIp);
      const ratingData = { ...req.body, ipAddress: hashedIp, raterId: user.id };
      
      const validatedRating = insertUserRatingSchema.parse(ratingData);

      // Authz: the rated user MUST be the conversation partner. canUserRate only
      // verifies a conversation between rater and conversationPartnerId, so without
      // this a client could pass a real partner id but rate an arbitrary third user.
      if (validatedRating.ratedUserId !== validatedRating.conversationPartnerId) {
        return res.status(403).json({ error: 'You can only rate your conversation partner' });
      }
      // No self-rating.
      if (validatedRating.ratedUserId === validatedRating.raterId) {
        return res.status(400).json({ error: 'You cannot rate yourself' });
      }

      const canRate = await storage.canUserRate(
        validatedRating.raterId,
        validatedRating.ratedUserId,
        validatedRating.conversationPartnerId
      );
      
      if (!canRate) {
        return res.status(403).json({ error: 'You are not eligible to rate this user' });
      }
      
      const rating = await storage.submitRating(validatedRating);
      
      // Security logging: User rated
      logSecurityEvent({
        event: SecurityEvent.USER_RATED,
        userId: user.id,
        targetUserId: validatedRating.ratedUserId,
        ipAddress: hashedIp,
        additionalData: { rating: validatedRating.rating }
      });
      
      if (!rating) {
        return res.json({ success: true, message: 'Rating submitted successfully' });
      }
      
      res.json({ 
        success: true, 
        message: 'Rating submitted successfully!',
        rating: {
          id: rating.id,
          rating: rating.rating,
          submittedAt: rating.submittedAt
        }
      });
    } catch (error) {
      console.error('Error submitting rating:', error);
      res.status(400).json({ error: 'Failed to submit rating' });
    }
  });

  // Get user rating (now requires authentication)
  app.get('/api/users/:id/rating', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const userId = req.params.id;
      const rating = await storage.getUserRating(userId);
      res.json(rating);
    } catch (error) {
      console.error('Error fetching user rating:', error);
      res.status(500).json({ error: 'Failed to fetch user rating' });
    }
  });

  // Check if user can rate another user
  app.get('/api/ratings/can-rate/:userId', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const { userId: targetUserId } = req.params;
      
      const canRate = await storage.canUserRate(user.id, targetUserId, targetUserId);
      
      res.json({ canRate });
    } catch (error) {
      console.error('Error checking rating eligibility:', error);
      res.status(500).json({ error: 'Failed to check eligibility', canRate: false });
    }
  });

  // Submit a detailed user report
  app.post('/api/users/report', authenticateSession, csrfProtection, reportLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const { reportedUserId, reasons, customReason, contextType, blockUser = false } = req.body;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      if (!reportedUserId || typeof reportedUserId !== 'string') {
        return res.status(400).json({ error: 'reportedUserId is required and must be a string (UUID)' });
      }

      // You can't report yourself (queue-pollution / abuse guard). (audit B12)
      if (reportedUserId === user.id) {
        return res.status(400).json({ error: 'You cannot report yourself' });
      }

      if (!reasons || !Array.isArray(reasons) || reasons.length === 0) {
        return res.status(400).json({ error: 'reasons is required and must be a non-empty array' });
      }

      // Validate reasons array - limit to 10 reasons max
      if (reasons.length > 10) {
        return res.status(400).json({ error: 'Maximum 10 reasons allowed' });
      }

      // Validate each reason is a non-empty string within a sane length bound
      if (!reasons.every((r: unknown) => typeof r === 'string' && r.length > 0 && r.length <= 100)) {
        return res.status(400).json({ error: 'Each reason must be a non-empty string up to 100 characters' });
      }

      // Sanitize each reason (strip angle brackets / control chars) — reasons are
      // free-form strings that surface in the admin queue. (audit B12)
      const sanitizedReasons = (reasons as string[]).map((r) => sanitizeText(r, 100)).filter((r) => r.length > 0);
      if (sanitizedReasons.length === 0) {
        return res.status(400).json({ error: 'reasons must contain at least one valid reason' });
      }

      const reportContext = contextType ?? 'profile';
      if (!REPORT_CONTEXT_TYPES.includes(reportContext)) {
        return res.status(400).json({ error: "contextType must be 'profile' or 'conversation'" });
      }

      // Sanitize custom reason if provided
      if (customReason != null && typeof customReason !== 'string') {
        return res.status(400).json({ error: 'customReason must be a string' });
      }
      let sanitizedCustomReason = customReason;
      if (customReason && typeof customReason === 'string') {
        sanitizedCustomReason = sanitizeText(customReason, 500);
        if (!validateTextLength(sanitizedCustomReason, 0, 500)) {
          return res.status(400).json({ error: 'Custom reason must be 500 characters or less' });
        }
      }
      
      // Check if reported user exists
      const reportedUser = await storage.getUser(reportedUserId);
      if (!reportedUser) {
        return res.status(404).json({ error: 'Reported user not found' });
      }
      
      if (typeof blockUser !== 'boolean') {
        return res.status(400).json({ error: 'blockUser must be a boolean' });
      }

      // Create the detailed report
      const report = await storage.reportUserDetailed(
        user.id,
        reportedUserId,
        sanitizedReasons,
        sanitizedCustomReason,
        undefined, // server timestamps reports, including those from older clients
        reportContext,
        blockUser
      );

      requestAlertCheck();

      // Conversation reports carry an immutable server-captured evidence snapshot
      // (last 20 messages both directions; audioData never copied). Best-effort:
      // a capture failure must not turn an already-filed report into a 500.
      if (reportContext === 'conversation') {
        try {
          await storage.captureReportEvidence(report.id, user.id, reportedUserId);
        } catch (evidenceError) {
          console.error('Report evidence capture failed (report still filed):', describeDbError(evidenceError));
          logSecurityEvent({
            event: SecurityEvent.USER_REPORTED,
            userId: user.id,
            targetUserId: reportedUserId,
            ipAddress: (req as any).hashedIp,
            additionalData: { evidenceCaptureFailed: true, reportId: report.id },
          });
        }
      }

      // Security logging: User reported
      logSecurityEvent({
        event: SecurityEvent.USER_REPORTED,
        userId: user.id,
        targetUserId: reportedUserId,
        ipAddress: (req as any).hashedIp,
        additionalData: { 
          reasons: reasons,
          hasCustomReason: !!sanitizedCustomReason 
        }
      });
      
      res.json({
        success: true,
        message: 'User reported successfully',
        blockApplied: blockUser,
        report
      });
    } catch (error) {
      console.error('Error reporting user:', describeDbError(error));
      res.status(500).json({ error: 'Failed to report user' });
    }
  });

  // Report a post
  app.post('/api/posts/:id/report', authenticateSession, csrfProtection, reportLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const postId = req.params.id;
      const { reasons, customReason } = req.body;

      // Explicit authorization validation - defense in depth
      if (!user || !user.id) {
        return res.status(401).json({ message: 'Unauthorized: Invalid session' });
      }

      if (!postId || typeof postId !== 'string') {
        return res.status(400).json({ error: 'Invalid post ID' });
      }

      if (!reasons || !Array.isArray(reasons) || reasons.length === 0) {
        return res.status(400).json({ error: 'reasons is required and must be a non-empty array' });
      }

      // Validate reasons array - limit to 10 reasons max
      if (reasons.length > 10) {
        return res.status(400).json({ error: 'Maximum 10 reasons allowed' });
      }

      // Define valid report reasons (must match frontend categories)
      const VALID_REASONS = [
        // Harassment & Abuse
        'Bullying or harassment',
        'Threats of violence or harm',
        'Child abuse or exploitation',
        'Hate speech or discrimination',
        'Targeted harassment',
        // Inappropriate Content
        'Spam or unwanted advertising',
        'Sexual content',
        'Graphic violence or disturbing content',
        'Self-harm or suicide content',
        // Misinformation
        'False information or fake news',
        'Scams or fraudulent content',
        'Misleading or deceptive claims',
        'Impersonation',
        // Privacy Violation
        'Sharing private information without consent',
        'Doxxing',
        'Revealing personal details',
        'Screenshot of private conversations',
        // Platform Violations
        'Illegal content',
        'Copyright infringement',
        'Promoting illegal activities',
        'Off-topic or inappropriate for feed',
        // Other
        'Something else (please explain below)'
      ];

      // Validate each reason is in the allowed list
      const invalidReasons = reasons.filter((r: any) => !VALID_REASONS.includes(r));
      if (invalidReasons.length > 0) {
        return res.status(400).json({
          error: 'Invalid report reason(s)',
          invalidReasons
        });
      }

      // Sanitize custom reason if provided
      if (customReason != null && typeof customReason !== 'string') {
        return res.status(400).json({ error: 'customReason must be a string' });
      }
      let sanitizedCustomReason = customReason;
      if (customReason && typeof customReason === 'string') {
        sanitizedCustomReason = sanitizeText(customReason, 500);
        if (!validateTextLength(sanitizedCustomReason, 0, 500)) {
          return res.status(400).json({ error: 'Custom reason must be 500 characters or less' });
        }
      }

      // Check if post exists
      const post = await storage.getPostById(postId);
      if (!post) {
        return res.status(404).json({ error: 'Post not found' });
      }

      // Prevent users from reporting their own posts
      if (post.userId === user.id) {
        return res.status(400).json({
          error: 'You cannot report your own post'
        });
      }

      // Create the post report
      const report = await storage.reportPost(
        user.id,
        postId,
        reasons,
        sanitizedCustomReason
      );

      requestAlertCheck();

      // Security logging: Post reported
      logSecurityEvent({
        event: SecurityEvent.USER_REPORTED, // Using USER_REPORTED for now, can add POST_REPORTED later
        userId: user.id,
        ipAddress: (req as any).hashedIp,
        additionalData: {
          action: 'report_post',
          postId: postId,
          postAuthorId: post.userId,
          reasons: reasons,
          hasCustomReason: !!sanitizedCustomReason
        }
      });

      res.json({
        success: true,
        message: 'Post reported successfully',
        report: report
      });
    } catch (error: any) {
      if (error instanceof PostUnavailableError) return res.status(404).json({ error: 'Post not found' });
      console.error('Error reporting post:', describeDbError(error));

      // Check for duplicate report error (unique constraint violation)
      if (isUniqueViolation(error)) {
        return res.status(409).json({
          error: 'You have already reported this post'
        });
      }

      res.status(500).json({ error: 'Failed to report post' });
    }
  });

  // Get list of users this user has reported
  app.get('/api/users/:id/reported-users', authenticateSession, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const reporterId = req.params.id;
      
      // Security: Only allow users to fetch their own reported users list
      if (user.id !== reporterId) {
        return res.status(403).json({ error: 'You can only view your own reported users' });
      }
      
      const reportedUserIds = await storage.getReportedUsers(reporterId);
      res.json(reportedUserIds);
    } catch (error) {
      console.error('Error fetching reported users:', error);
      res.status(500).json({ error: 'Failed to fetch reported users' });
    }
  });

  // Populate missing avatarUrl values for all users
  app.post('/api/admin/populate-avatars', requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      logSecurityEvent({
        event: SecurityEvent.ADMIN_ACTION,
        userId: admin.userId,
        ipAddress: (req as any).hashedIp,
        additionalData: { action: 'populate_avatars_requested' }
      });

      // Get all users with NULL avatarUrl
      const usersWithoutAvatars = await storage.getAllUsersWithoutAvatars();
      console.log(`[AVATAR] Found ${usersWithoutAvatars.length} users without avatarUrl`);
      let updatedCount = 0;

      for (const dbUser of usersWithoutAvatars) {
        try {
          // Generate avatar for this user
          const avatarUrl = generateAvatarFromUser(dbUser);
          await storage.updateUser(dbUser.id, { avatarUrl });
          updatedCount++;
          console.log(`[AVATAR] Updated user ${dbUser.id} with avatar: ${avatarUrl}`);
        } catch (error) {
          console.error('[AVATAR] Failed to generate avatar for user', dbUser.id, error);
        }
      }

      console.log(`[AVATAR] Population complete: Updated ${updatedCount} users`);
      res.json({
        success: true,
        message: `Updated ${updatedCount} users with missing avatars`
      });
    } catch (error) {
      console.error('Error populating avatars:', error);
      res.status(500).json({ error: 'Failed to populate avatars' });
    }
  });

  // Avatar proxy endpoint - proxies avatar requests through our server to avoid CORS/firewall issues
  app.get('/api/avatars/:userId/:style/:seed', async (req, res) => {
    try {
      const { userId, style, seed } = req.params;

      // Validate style to prevent injection
      const allowedStyles = ['avataaars', 'bottts'];
      if (!allowedStyles.includes(style)) {
        return res.status(400).json({ error: 'Invalid avatar style' });
      }

      // Format: svg (default, web) or png (mobile — RN Image cannot render SVG)
      const format = req.query.format === undefined ? 'svg' : String(req.query.format);
      if (format !== 'svg' && format !== 'png') {
        return res.status(400).json({ error: 'Invalid avatar format' });
      }

      // Build DiceBear URL
      const diceBearUrl = `https://api.dicebear.com/7.x/${style}/${format}?seed=${encodeURIComponent(seed)}${format === 'png' ? '&size=200' : ''}`;
      console.log('[AVATAR PROXY] Fetching avatar from DiceBear');

      // Fetch from DiceBear API
      const response = await fetch(diceBearUrl);

      if (!response.ok) {
        console.error(`[AVATAR PROXY] DiceBear API error: ${response.status}`);
        return res.status(response.status).json({ error: 'Failed to fetch avatar from DiceBear' });
      }

      // Set appropriate headers
      res.setHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year (avatars are deterministic)
      res.setHeader('Access-Control-Allow-Origin', '*'); // Allow CORS

      if (format === 'png') {
        res.setHeader('Content-Type', 'image/png');
        res.send(Buffer.from(await response.arrayBuffer()));
      } else {
        res.setHeader('Content-Type', 'image/svg+xml');
        res.send(await response.text());
      }
    } catch (error) {
      console.error('[AVATAR PROXY] Error fetching avatar:', error);
      res.status(500).json({ error: 'Failed to proxy avatar' });
    }
  });

  // Get interests that have sufficient questions for trivia
  app.get('/api/interests/available', async (req, res) => {
    try {
      const minQuestions = 10; // Minimum questions to consider interest "available"
      const available: string[] = [];

      for (const interest of INTERESTS) {
        const { total } = await storage.getTriviaQuestions({
          interest,
          isActive: true,
          page: 1,
          limit: 1
        });

        if (total >= minQuestions) {
          available.push(interest);
        }
      }

      res.json({ interests: available });
    } catch (error) {
      console.error('Error checking available interests:', error);
      // Fallback to all interests if check fails
      res.json({ interests: INTERESTS });
    }
  });

  // Invite gate — unauthenticated public endpoints.
  // Joining rule — unauthenticated public endpoints.
  app.get('/api/join/policy', async (_req, res) => {
    try {
      res.json(toPublicJoinPolicy(await getJoinPolicy()));
    } catch (error) {
      console.error('Join policy error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to load the joining rule' });
    }
  });

  // Yes/no only — never a distance. Coordinates are not stored or logged.
  app.post('/api/join/check', joinCheckLimiter, async (req, res) => {
    try {
      const { latitude, longitude } = req.body ?? {};
      res.json({ nearby: isNearby(await getJoinPolicy(), latitude, longitude) });
    } catch (error) {
      console.error('Join check error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to check location' });
    }
  });

  // Kept for app versions that predate joining rules: they only understand
  // "code needed or not", so every rule except open reads as required.
  app.get('/api/invite/required', async (_req, res) => {
    try {
      res.json({ required: (await getJoinPolicy()).rule !== 'open' });
    } catch (error) {
      console.error('Invite required error:', safeDbError(error));
      res.json({ required: true }); // fail closed
    }
  });

  app.post('/api/invite/validate', inviteValidateLimiter, async (req, res) => {
    try {
      const { code } = req.body ?? {};
      if (typeof code !== 'string') return res.status(400).json({ message: 'code is required' });
      // When the gate is off the step is never shown; treat any input as fine.
      const { rule } = await getJoinPolicy();
      if (rule === 'open') return res.json({ valid: true });
      // Old apps only know the code screen; under nearby no code can get anyone in.
      if (!ruleUsesCode(rule)) return res.json({ valid: false });
      res.json({ valid: await isCodeValid(normalizeCode(code)) });
    } catch (error) {
      console.error('Invite validate error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to validate code' });
    }
  });

  // Self-serve invite request. Anti-enumeration: identical generic 200 whether or
  // not a row was written (duplicate email = silent no-op). No email is sent here —
  // only operator approval triggers one, so this can't spam third parties.
  app.post('/api/invite/request', inviteRequestLimiter, async (req, res) => {
    try {
      const parsed = requestInviteSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: 'A valid email and 18+ confirmation are required' });
      }
      // Gate off = open signup, so there is nothing to request — accept with the
      // same generic response (no behavioral signal) but store no PII: this
      // endpoint must not be a dormant email-collection surface.
      if (ruleUsesCode((await getJoinPolicy()).rule)) {
        // Already-registered emails have nothing to request. Skip the write —
        // same silent no-op as a duplicate email — so the response is identical
        // on every path and never signals whether the address is registered.
        // Case-insensitive: stored credential emails are case-preserved, so a
        // mixed-case registrant (Alice@Example.com) must still be detected when
        // the request arrives lowercased. Scoped to this skip only — auth flows
        // keep using the exact-match getUserCredentialByEmail.
        const normalizedEmail = parsed.data.email.trim().toLowerCase();
        const existing = await storage.getUserCredentialByEmailInsensitive(normalizedEmail);
        if (!existing) {
          await createInviteRequest(parsed.data.email, parsed.data.message);
        }
      }
      res.json({ message: "Thanks — if your request is approved you'll receive an invitation by email." });
    } catch (error) {
      // PII guard: the raw requester email can ride along in DB errors — see safeDbError.
      console.error('Invite request error:', safeDbError(error));
      res.status(500).json({ message: 'Failed to submit request' });
    }
  });

  // Liveness + DB connectivity health check (unauthenticated).
  app.get('/api/health', async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ status: 'ok', db: 'up', timestamp: new Date().toISOString() });
    } catch {
      // No error detail returned — health probe must not leak internals.
      res.status(503).json({ status: 'degraded', db: 'down', timestamp: new Date().toISOString() });
    }
  });

  // Health check endpoint for trivia system
  app.get('/api/health/trivia', async (req, res) => {
    try {
      const { total } = await storage.getTriviaQuestions({ page: 1, limit: 1 });

      if (total === 0) {
        return res.status(503).json({
          status: 'unhealthy',
          message: 'No trivia questions in database',
          questionCount: 0
        });
      }

      // Check coverage by interest
      const interests = INTERESTS;
      const coverage: Record<string, number> = {};

      for (const interest of interests) {
        const { total: interestTotal } = await storage.getTriviaQuestions({
          interest,
          page: 1,
          limit: 1
        });
        coverage[interest] = interestTotal;
      }

      const emptyInterests = Object.entries(coverage)
        .filter(([_, count]) => count === 0)
        .map(([interest]) => interest);

      res.json({
        status: emptyInterests.length > 0 ? 'degraded' : 'healthy',
        questionCount: total,
        coverage,
        emptyInterests,
        message: emptyInterests.length > 0
          ? `Some interests have no questions: ${emptyInterests.join(', ')}`
          : 'All interests have questions'
      });
    } catch (error) {
      res.status(500).json({
        status: 'error',
        message: 'Failed to check trivia health',
        error: String(error)
      });
    }
  });

  // Register admin routes (admin panel endpoints)
  registerAdminRoutes(app, authenticateSession);

  // Clean up expired sessions periodically
  setInterval(async () => {
    try {
      await storage.deleteExpiredAnonymousSessions();
      await expireAgeSessions();
      await expireSignupMarkers();
    } catch (error) {
      console.error('Session cleanup error:', error);
    }
  }, 60000); // Every minute

  // Clean up expired CSRF tokens periodically (PostgreSQL-backed)
  setInterval(async () => {
    try {
      await storage.cleanupExpiredCsrfTokens();
    } catch (error) {
      console.error('CSRF token cleanup error:', error);
    }
  }, 5 * 60000); // Every 5 minutes

  // Clean up expired rate limits periodically (PostgreSQL-backed)
  setInterval(async () => {
    try {
      await storage.cleanupExpiredRateLimits();
    } catch (error) {
      console.error('Rate limit cleanup error:', error);
    }
  }, 5 * 60000); // Every 5 minutes

  return httpServer;
}
