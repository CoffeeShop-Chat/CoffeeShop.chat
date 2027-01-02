import { sql } from "drizzle-orm";
import {
  INTERESTS, DIFFICULTIES, TIERS, BEAN_REASONS,
  AGE_RANGES, GENDERS, LOCATIONS, COUNTRIES, BANGLADESH_DISTRICTS,
} from './constants';
import type { Country, City } from './constants';
import { check, serial, pgTable, text, varchar, boolean, timestamp, uuid, real, integer, jsonb, index, unique, uniqueIndex, primaryKey, foreignKey } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// What keeps the deploy's schema step (`drizzle-kit push`) from dropping and
// re-adding things on every run. Both were found on 2026-12-26; a failure
// between the drop and the add would have left the thing missing.
//
//   1. Foreign keys. drizzle names one `<table>_<column>_<other table>_<other
//      column>_fk`. Postgres keeps only the first 63 bytes of a name, so for a
//      longer one the name in the database never equals the name in the code,
//      and every run drops the key and adds it again. A key whose generated
//      name is longer than 63 bytes is therefore declared with foreignKey() and
//      a name written out here. These three are the cut-off names existing
//      databases already hold, so nothing has to be renamed anywhere.
//   2. Indexes that put a plain column next to an expression. drizzle-kit reads
//      such an index back with every column marked as an expression and can
//      never match it to the code. Write every column of such an index as SQL
//      (sql`incident_id`, not table.incidentId). The price: drizzle-kit then
//      compares nothing but the name, so a changed index needs a new name.
//
// tests/unit/schemaGuard.test.ts fails on a new case of either;
// tests/integration/guardedDbPush.test.ts proves a repeat run remakes nothing.
export const LONG_FOREIGN_KEY_NAMES = {
  moderationCorrectionsReview: "moderation_corrections_review_id_moderation_quality_reviews_id_",
  incidentReviewCoverageReview: "incident_review_coverage_review_id_incident_follow_up_reviews_i",
  adminLockdownAlertsIncident: "admin_lockdown_alerts_incident_id_admin_lockdown_incidents_id_f",
} as const;

export const users = pgTable("users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  username: varchar("username", { length: 50 }).notNull().unique(),
  email: varchar("email"),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  avatarUrl: varchar("avatar_url", { length: 255 }),
  replitAuthId: varchar("replit_auth_id").unique(),
  ageRange: varchar("age_range", { length: 20 }),
  gender: varchar("gender", { length: 20 }),
  bio: varchar("bio", { length: 200 }),
  latitude: real("latitude"),
  longitude: real("longitude"),
  district: varchar("district", { length: 50 }), // Deprecated - kept for backwards compatibility
  country: varchar("country", { length: 50 }),
  city: varchar("city", { length: 50 }),
  isRegistered: boolean("is_registered").default(false),
  lastActive: timestamp("last_active").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  averageRating: integer("average_rating").default(0),
  ratingCount: integer("rating_count").default(0),
  tier: varchar("tier", { length: 10 }).notNull().default("free"),       // 'free' | 'pro'
  proExpiresAt: timestamp("pro_expires_at"),                              // null unless Pro
  showOnlineStatus: boolean("show_online_status").notNull().default(true),
  ghostMode: boolean("ghost_mode").notNull().default(false),             // hide from discovery
  beanBalance: integer("bean_balance").notNull().default(0), // cached balance in centibeans (1 Bean = 100); ledger is source of truth
  ageAttestedAt: timestamp("age_attested_at"),               // set at creation when the user confirms 18+; null on legacy/fixture rows
  joinedVia: varchar("joined_via", { length: 10 }),           // 'open' | 'code' | 'nearby' — how the account passed the joining rule; null on rows that predate it. Never in a public or other-user payload: only the admin user listing and the person's own data export.
  // HMAC-SHA-256 of the sign-up IP (IP_HASH_SECRET), for spotting and banning
  // spam waves from one network. Personal data: never in any client payload
  // except the person's own data export; the admin tools use it server-side
  // only. Null on rows that predate it (2026-12-16) or when the IP was unreadable.
  signupIpHash: varchar("signup_ip_hash", { length: 64 }),
}, (table) => [
  index("users_location_idx").on(table.latitude, table.longitude),
  index("users_last_active_idx").on(table.lastActive),
  index("users_signup_ip_hash_idx").on(table.signupIpHash),
]);

export const inviteCodes = pgTable("invite_codes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  code: varchar("code", { length: 16 }).notNull().unique(),
  label: text("label"),
  usedByUserId: uuid("used_by_user_id").references(() => users.id, { onDelete: "set null" }),
  usedAt: timestamp("used_at"),
  revoked: boolean("revoked").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type InviteCode = typeof inviteCodes.$inferSelect;

export const inviteRequests = pgTable("invite_requests", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email", { length: 255 }).notNull().unique(), // stored lowercased/trimmed
  message: text("message"),                                    // requester note, sanitized, ≤500 chars
  status: varchar("status", { length: 16 }).notNull().default("pending"), // 'pending' | 'approved' | 'denied'
  inviteCodeId: uuid("invite_code_id").references(() => inviteCodes.id, { onDelete: "set null" }),
  emailSent: boolean("email_sent").notNull().default(false),   // approval email actually went out
  createdAt: timestamp("created_at").notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
});

export type InviteRequest = typeof inviteRequests.$inferSelect;

// Runtime server settings an admin can change without a restart. One row per
// key; `value` is validated by that key's Zod schema on every read and write.
export const serverSettings = pgTable("server_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by"), // admin's user id; deliberately no FK so erasing an admin never blocks
});

export const userInterests = pgTable("user_interests", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id),
  interest: varchar("interest", { length: 50 }).notNull(),
}, (table) => [
  index("user_interests_user_id_idx").on(table.userId),
  index("user_interests_interest_idx").on(table.interest),
]);

export const posts = pgTable("posts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id),
  content: varchar("content", { length: 200 }).notNull(),
  latitude: real("latitude"),
  longitude: real("longitude"),
  // Locale snapshot, set once at creation from the author's account location and
  // never updated — a post belongs to the locale it was created in (snapshot model).
  city: varchar("city"),
  country: varchar("country"),
  createdAt: timestamp("created_at").defaultNow(),
  commentCount: integer("comment_count").default(0),
  // Denormalised cache of post_likes rows. Moved only when a row actually moves
  // (see storage.likePost / unlikePost). NOTE the one path that bypasses those:
  // `post_likes.user_id` is ON DELETE CASCADE, so erasing a user would silently
  // drop their like rows off other people's posts with nothing decrementing this
  // counter — `storage.deleteUserCompletely` therefore decrements it explicitly
  // before deleting the user. Same story for `comment_count` above.
  likeCount: integer("like_count").default(0),
}, (table) => [
  index("posts_location_idx").on(table.latitude, table.longitude),
  index("posts_created_at_idx").on(table.createdAt),
  index("posts_city_country_idx").on(table.country, table.city),
]);

// One-shot data-migration markers. A row means the named migration has fully
// applied; startup migrations that must never re-run (e.g. backfills that would
// mis-stamp later data) check this before doing anything.
export const appMigrations = pgTable("app_migrations", {
  name: varchar("name").primaryKey(),
  appliedAt: timestamp("applied_at").defaultNow().notNull(),
});

// One like per user per post — enforced by the DB, not by application code:
// post_likes_post_user_uq is what makes a concurrent double-like impossible.
export const postLikes = pgTable("post_likes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  unique("post_likes_post_user_uq").on(table.postId, table.userId),
  index("post_likes_post_id_idx").on(table.postId),
  index("post_likes_user_id_idx").on(table.userId),
]);

export const postComments = pgTable("post_comments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("post_comments_post_id_idx").on(table.postId),
  index("post_comments_user_id_idx").on(table.userId),
  index("post_comments_created_at_idx").on(table.createdAt),
]);

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  senderId: uuid("sender_id").notNull().references(() => users.id),
  receiverId: uuid("receiver_id").notNull().references(() => users.id),
  content: text("content").notNull(),
  messageType: varchar("message_type", { length: 10 }).default("text").notNull(), // 'text' | 'audio'
  audioData: text("audio_data"), // Base64 encoded audio for voice messages
  audioDuration: integer("audio_duration"), // Duration in seconds for voice messages
  // The message this one answers (same conversation; checked by the server on
  // send). If that message is erased the reply stays and simply loses its quote.
  replyToId: uuid("reply_to_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
  isRead: boolean("is_read").default(false),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  // ON DELETE SET NULL looks up the replies to every deleted message.
  index("messages_reply_to_idx").on(table.replyToId),
  index("messages_sender_receiver_idx").on(table.senderId, table.receiverId),
  index("messages_receiver_read_idx").on(table.receiverId, table.isRead),
  index("messages_created_at_idx").on(table.createdAt),
  // One conversation in time order (chat history, latest-message lookups).
  index("messages_receiver_sender_created_idx").on(table.receiverId, table.senderId, table.createdAt),
]);

// Anonymous sessions for non-registered users
export const anonymousSessions = pgTable("anonymous_sessions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id),
  sessionToken: varchar("session_token", { length: 255 }).notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  // The every-minute expired-session sweep filters on expires_at; without an
  // index it scanned the whole table (sessions now live 30 days).
  index("anonymous_sessions_expires_at_idx").on(table.expiresAt),
  index("anonymous_sessions_user_id_idx").on(table.userId),
]);

// A row means replies only. Keep private preferences out of public user payloads.
export const closedInboxes = pgTable("closed_inboxes", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
});

export const chatDismissals = pgTable("chat_dismissals", {
  recipientId: uuid("recipient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  senderId: uuid("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  dismissedAt: timestamp("dismissed_at").notNull(),
  throughAt: timestamp("through_at").notNull(),
}, table => [primaryKey({ columns: [table.recipientId, table.senderId] })]);

export const moderationDeliveries = pgTable("moderation_deliveries", {
  key: text("key").primaryKey(),
  claimedAt: timestamp("claimed_at").notNull().defaultNow(),
  sentAt: timestamp("sent_at"),
});

export const ignoredUsers = pgTable("ignored_users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id),
  ignoredUserId: uuid("ignored_user_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("ignored_users_user_id_idx").on(table.userId),
  index("ignored_users_composite_idx").on(table.userId, table.ignoredUserId),
]);

export const userFavorites = pgTable("user_favorites", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  favoriteUserId: uuid("favorite_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("user_favorites_user_id_idx").on(table.userId),
  index("user_favorites_composite_idx").on(table.userId, table.favoriteUserId),
]);

export const FRIENDSHIP_STATUSES = ['pending', 'accepted', 'declined'] as const;

// Mutual-consent friendship graph (request -> accept). One row per ordered pair;
// a friendship is a row in EITHER direction with status 'accepted'. Separate from
// the one-way userFavorites bookmark.
export const friendships = pgTable("friendships", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  requesterId: uuid("requester_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  addresseeId: uuid("addressee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|accepted|declined|removed (the last two: the requester may not ask again)
  createdAt: timestamp("created_at").notNull().defaultNow(),
  respondedAt: timestamp("responded_at"),
}, (t) => [
  unique("friendships_pair_uq").on(t.requesterId, t.addresseeId),
  index("friendships_addressee_idx").on(t.addresseeId),
  index("friendships_requester_idx").on(t.requesterId),
]);

export const sendFriendRequestSchema = z.object({ addresseeId: z.string().uuid() });

export const requestInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  message: z.string().max(500).optional(),
  ageAttested: z.literal(true),
});

export type Friendship = typeof friendships.$inferSelect;

export const userRatings = pgTable("user_ratings", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  raterId: uuid("rater_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ratedUserId: uuid("rated_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  conversationPartnerId: uuid("conversation_partner_id").notNull().references(() => users.id),
  rating: integer("rating").notNull(),
  submittedAt: timestamp("submitted_at").defaultNow().notNull(),
  processedAt: timestamp("processed_at"),
  ipAddress: text("ip_address").notNull(),
}, (table) => ({
  // Explicit short, stable names — the auto-generated names exceed Postgres's
  // 63-char identifier limit and get truncated in the DB, so these are clearer
  // and deterministic.
  //
  // COLUMN ORDER MATTERS: list a multi-column unique rule's columns in the order
  // the table declares them. drizzle-kit reads the rule back from the database
  // in table-column order, so any other order looks like a change on every push
  // and the rule is dropped and added again. Adding a unique rule to a table
  // that has rows makes drizzle-kit ask "truncate the table?", which `--force`
  // does not answer: without a terminal the whole push gives up and exits 0.
  // This rule was declared (conversation_partner_id, rater_id, rated_user_id)
  // until 2026-12-26, and the first saved rating silently switched production's
  // schema step off. A database made before then keeps the rule in its old
  // column order, which enforces the same thing. Pinned for every table by
  // tests/unit/schemaGuard.test.ts.
  // There is deliberately NO unique (ip, rated user) constraint any more: in a
  // café everyone shares one IP, and it silently discarded every rating after
  // the first (dropped 2026-12-16). One rating per rater and rated user is the
  // rule (submitRating updates instead of inserting; the conversation-partner
  // constraint below backs it). `ipAddress` (hashed) stays as an abuse signal.
  uniqueConversationRating: unique("user_ratings_convo_uq").on(table.raterId, table.ratedUserId, table.conversationPartnerId),
}));

// These moderation timestamps store UTC without an offset. Supply the same
// UTC value for ORM inserts even when the database session uses local time.
const moderationTimestamp = (name: string) =>
  timestamp(name).defaultNow().$defaultFn(() => new Date()).notNull();

export const userReports = pgTable("user_reports", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  reporterId: uuid("reporter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reportedUserId: uuid("reported_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reasons: jsonb("reasons").$type<string[]>().default(sql`'[]'::jsonb`).notNull(),
  customReason: text("custom_reason"),
  reportTimestamp: moderationTimestamp("report_timestamp"),
  createdAt: timestamp("created_at").defaultNow(),
  status: varchar("status", { length: 20 }).default("pending").notNull(), // pending, reviewed, dismissed
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  adminNotes: text("admin_notes"),
  contextType: varchar("context_type", { length: 20 }).default("profile").notNull(), // 'profile' | 'conversation' — conversation reports carry a reportEvidence snapshot
}, (table) => [
  index("user_reports_status_idx").on(table.status),
  index("user_reports_reviewed_idx").on(table.reviewedAt).where(sql`reviewed_at IS NOT NULL`),
  index("user_reports_reported_user_idx").on(table.reportedUserId),
]);

// One active moderator request per account. Removed when its report closes.
export const ageChecks = pgTable("age_checks", {
  reportId: uuid("report_id").primaryKey().references(() => userReports.id, {onDelete:"cascade"}),
  userId: uuid("user_id").notNull().unique().references(() => users.id, {onDelete:"cascade"}),
  state: text("state").notNull().default("requested"),
  attempts: integer("attempts").notNull().default(0),
  challenge: uuid("challenge"),
  sessionId: uuid("session_id").unique(),
  expiresAt: timestamp("expires_at", {withTimezone:true}),
  lastPoll: timestamp("last_poll", {withTimezone:true}),
});

// Post reports for content moderation
export const postReports = pgTable("post_reports", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  reporterId: uuid("reporter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Keep the incident and immutable report_evidence snapshot if the post is deleted.
  postId: uuid("post_id").notNull(),
  reasons: jsonb("reasons").$type<string[]>().default(sql`'[]'::jsonb`).notNull(),
  customReason: text("custom_reason"),
  reportTimestamp: moderationTimestamp("report_timestamp"),
  createdAt: timestamp("created_at").defaultNow(),
  status: varchar("status", { length: 20 }).default("pending").notNull(), // pending, reviewed, dismissed
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  adminNotes: text("admin_notes"),
}, (table) => [
  index("post_reports_status_idx").on(table.status),
  index("post_reports_reviewed_idx").on(table.reviewedAt).where(sql`reviewed_at IS NOT NULL`),
  index("post_reports_post_id_idx").on(table.postId),
  index("post_reports_reporter_id_idx").on(table.reporterId),
]);

// Work state is separate from public report records. Either report type
// may own the row, and deleting that report removes the assignment.
export const moderationCaseWork = pgTable("moderation_case_work", {
  reportId: uuid("report_id").primaryKey(),
  userReportId: uuid("user_report_id").references(() => userReports.id, {onDelete:"cascade"}),
  postReportId: uuid("post_report_id").references(() => postReports.id, {onDelete:"cascade"}),
  ownerId: uuid("owner_id").references(() => users.id, {onDelete:"set null"}),
  claimUntil: timestamp("claim_until", {withTimezone:true}),
  requestedBy: uuid("requested_by").references(() => users.id, {onDelete:"set null"}),
}, () => [
  check("case_work_source", sql`num_nonnulls(user_report_id,post_report_id)=1 AND report_id=coalesce(user_report_id,post_report_id)`),
]);

// Optional comparisons for closed cases. No transcripts or free-form model
// output. The two unique references limit a report to one observation.
export const moderationObservations = pgTable("moderation_observations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userReportId: uuid("user_report_id").unique().references(() => userReports.id, {onDelete:"cascade"}),
  postReportId: uuid("post_report_id").unique().references(() => postReports.id, {onDelete:"cascade"}),
  model: text("model").notNull(),
  version: text("version").notNull(),
  language: text("language").notNull(),
  judgment: text("judgment").notNull(),
  prediction: text("prediction"),
  state: text("state").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  readyAt: timestamp("ready_at", {withTimezone:true}).defaultNow().notNull(),
  createdAt: timestamp("created_at", {withTimezone:true}).defaultNow().notNull(),
  completedAt: timestamp("completed_at", {withTimezone:true}),
}, table => [
  index("moderation_observations_ready_idx").on(table.state, table.readyAt),
  index("moderation_observations_created_idx").on(table.createdAt),
  check("moderation_observations_one_report", sql`num_nonnulls(${table.userReportId}, ${table.postReportId}) = 1`),
]);

// IDs only while sampling. A message deletion cancels any pending inference.
export const moderationPilotJobs = pgTable("moderation_pilot_jobs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  messageId: uuid("message_id").unique().references(() => messages.id, { onDelete: "set null" }),
  generation: uuid("generation").notNull(),
  state: text("state").notNull().default("queued"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("moderation_pilot_jobs_created_idx").on(table.createdAt)]);

// Reviewer labels stay separate from reports, enforcement and evidence.
// No transcripts or free text in the feedback dataset.
export const moderationPilotReviews = pgTable("moderation_pilot_reviews", {
  reportId: uuid("report_id").primaryKey().references(() => userReports.id, { onDelete: "cascade" }),
  model: text("model").notNull(),
  version: text("version").notNull(),
  prediction: text("prediction").notNull(),
  category: text("category"),
  language: text("language"),
  escalatedBy: uuid("escalated_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("moderation_pilot_reviews_created_idx").on(table.createdAt)]);

// Immutable evidence snapshot for conversation, post and automatic reports. Server-captured copy of
// the last messages between reporter and reported at report time; survives
// message deletion AND account erasure — the report_id column deliberately
// carries no FK, so evidence outlives its parent user_reports row if the
// reported (or reporting) account is deleted (legal-obligation retention).
// Purged 90 days after the report reaches a terminal status, or — for
// evidence orphaned by a cascaded-away report — 90 days after capturedAt
// (see storage.ts#purgeExpiredReportEvidence). audioData is never copied.
export const reportEvidence = pgTable("report_evidence", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  reportId: uuid("report_id").notNull(), // no FK — evidence must survive report/account deletion (see purge fallback)
  messageId: uuid("message_id").notNull(), // no FK — snapshot must survive message deletion
  senderId: uuid("sender_id").notNull(),   // no FK — snapshot must survive account deletion
  content: text("content").notNull(),
  messageType: varchar("message_type", { length: 10 }).notNull(),
  messageCreatedAt: timestamp("message_created_at").notNull(),
  capturedAt: timestamp("captured_at").defaultNow().notNull(),
}, (table) => [
  index("report_evidence_report_idx").on(table.reportId),
  index("report_evidence_post_author_idx").on(table.senderId).where(sql`message_type='post'`),
]);

// Enforcement ladder actions (warn/restrict/ban records). Bans also keep their
// row in bannedUsers (source of truth for ban enforcement); this table is the
// user's moderation history / strike record. Automation may only insert
// 'restrict' rows (source='auto'); bans are always human.
export const moderationActions = pgTable("moderation_actions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  action: varchar("action", { length: 20 }).notNull(),  // 'warn' | 'restrict' | 'ban'
  reason: text("reason").notNull(),
  source: varchar("source", { length: 10 }).notNull().default("admin"), // 'admin' | 'auto'
  reportId: uuid("report_id").references(() => userReports.id, { onDelete: "set null" }), // optional provenance; nulls on report deletion (history row survives)
  expiresAt: timestamp("expires_at"),   // time-limited restrictions and temporary bans
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),      // admin user id; null for 'auto'; nulls on admin account deletion (history row survives)
  createdAt: moderationTimestamp("created_at"),
}, (table) => [
  index("moderation_actions_user_idx").on(table.userId),
  index("moderation_actions_created_at_idx").on(table.createdAt),
]);

// A report can support a single temporary cross-conversation limit.
export const contactReviewLimits = pgTable("contact_review_limits", {
  reportId: uuid("report_id").primaryKey().references(() => userReports.id, {onDelete:"cascade"}),
  actionId: uuid("action_id").notNull().references(() => moderationActions.id, {onDelete:"cascade"}),
}, table => [index("contact_review_limits_action_idx").on(table.actionId)]);

// Admin users with role-based access and password authentication
export const admins = pgTable("admins", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 20 }).notNull().default("moderator"), // super_admin, moderator
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  mustChangePassword: boolean("must_change_password").default(true).notNull(),
  failedLoginAttempts: integer("failed_login_attempts").default(0).notNull(),
  lockedUntil: timestamp("locked_until"),
  lastLogin: timestamp("last_login"),
  accessReviewDueAt: timestamp("access_review_due_at", { withTimezone: true }).notNull()
    .default(sql`(((now() AT TIME ZONE 'UTC') + interval '3 months') AT TIME ZONE 'UTC')`),
  accessReviewPausedAt: timestamp("access_review_paused_at", { withTimezone: true }),
  lastPanelActivityAt: timestamp("last_panel_activity_at", { withTimezone: true }),
  inactivityProtectedUntil: timestamp("inactivity_protected_until", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow(),
  createdBy: uuid("created_by").references(() => users.id),
  // NULL inherits the moderator preset. An empty list grants no tools.
  permissions: text("permissions").array(),
  permissionRevision: uuid("permission_revision"),
  // Independent of password lockouts. Only a super admin can restore access.
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  // Second sign-in step (TOTP). Secrets are AES-256-GCM with ADMIN_TWO_STEP_KEY,
  // never plain text. See server/adminTwoStep.ts.
  twoStepSecret: text("two_step_secret"),
  twoStepPendingSecret: text("two_step_pending_secret"), // during set-up or a move to a new phone
  twoStepEnabledAt: timestamp("two_step_enabled_at"),
  twoStepLastStep: integer("two_step_last_step"), // last 30-second step accepted: a code works once
}, (table) => [
  index("admins_user_id_idx").on(table.userId),
  index("admins_role_idx").on(table.role),
  index("admins_email_idx").on(table.email),
]);

// A pending proposal never appears in the authorization queries.
export const moderatorAccessRequests = pgTable(
  "moderator_access_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminId: uuid("admin_id")
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by").references(() => admins.id, {
      onDelete: "set null",
    }),
    revision: uuid("revision"),
    previous: text("previous").array().notNull(),
    permissions: text("permissions").array().notNull(),
    hours: integer("hours"),
    grantUntil: timestamp("grant_until", { withTimezone: true }),
    reason: text("reason").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decision: text("decision"),
    decidedBy: uuid("decided_by").references(() => admins.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    rejectionReadAt: timestamp("rejection_read_at", { withTimezone: true }),
    decisionReason: text("decision_reason"),
  },
  (table) => [
    index("moderator_access_pending_idx")
      .on(table.adminId, table.expiresAt)
      .where(sql`${table.decision} IS NULL`),
    index("moderator_access_queue_idx").on(table.requestedAt),
    index("moderator_access_unread_idx")
      .on(table.requestedBy, table.decidedAt)
      .where(sql`${table.decision} = 'rejected' AND ${table.rejectionReadAt} IS NULL`),
  ]
);

// Temporary access stays independent of the permanent permissions reviewed each quarter.
export const moderatorTemporaryGrants = pgTable("moderator_temporary_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminId: uuid("admin_id").notNull().references(() => admins.id, { onDelete: "cascade" }),
  permission: text("permission").notNull(),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  endReason: text("end_reason"),
}, table => [
  uniqueIndex("moderator_temporary_open_idx").on(table.adminId,table.permission).where(sql`${table.endedAt} IS NULL`),
  index("moderator_temporary_due_idx").on(table.expiresAt).where(sql`${table.endedAt} IS NULL`),
]);

// Automated actions have no human actor. Keep a separate record even after restoration.
export const moderatorInactivitySuspensions = pgTable("moderator_inactivity_suspensions", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminId: uuid("admin_id").notNull().references(() => admins.id, { onDelete: "cascade" }),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }).notNull(),
  deadline: timestamp("deadline", { withTimezone: true }).notNull(),
  sessionsEnded: integer("sessions_ended").notNull(),
}, table => [
  uniqueIndex("moderator_inactivity_event_idx").on(table.adminId, table.suspendedAt),
]);

// Network bans: refuse new sign-ups whose hashed IP matches. Keyed by the
// hash (never the raw IP). created_by is the admin's user id and nulls on that
// account's deletion so the ban survives.
export const ipBans = pgTable("ip_bans", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  ipHash: varchar("ip_hash", { length: 64 }).notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("ip_bans_ip_hash_idx").on(table.ipHash),
]);

export type IpBan = typeof ipBans.$inferSelect;

// Banned users tracking
export const bannedUsers = pgTable("banned_users", {
  appealPolicy: text("appeal_policy").notNull().default("legacy"),
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  // Nullable: deleting a staff account keeps their bans in force (2026-12-22).
  bannedBy: uuid("banned_by").references(() => users.id, { onDelete: "set null" }),
  reason: text("reason").notNull(),
  bannedAt: timestamp("banned_at").defaultNow().notNull(),
  expiresAt: timestamp("expires_at"), // null = permanent ban
  isActive: boolean("is_active").default(true).notNull(),
}, (table) => [
  index("banned_users_user_id_idx").on(table.userId),
  index("banned_users_is_active_idx").on(table.isActive),
]);

// A ban row can be reused. An appeal belongs only to its original ban instant.
export const banAppeals = pgTable("ban_appeals", {
  id: uuid("id").primaryKey().defaultRandom(),
  banId: uuid("ban_id").notNull().references(()=>bannedUsers.id,{onDelete:"cascade"}),
  bannedAt: timestamp("banned_at").notNull(),
  originalModeratorId: uuid("original_moderator_id").references(()=>users.id,{onDelete:"set null"}),
  statement: text("statement"),
  status: text("status").notNull().default("pending"),
  submittedAt: timestamp("submitted_at",{withTimezone:true}).notNull().defaultNow(),
  decidedAt: timestamp("decided_at",{withTimezone:true}),
  decidedBy: uuid("decided_by").references(()=>users.id,{onDelete:"set null"}),
}, table=>[
  unique("ban_appeals_once").on(table.banId,table.bannedAt),
  index("ban_appeals_queue").on(table.status,table.submittedAt),
  index("ban_appeals_decided_idx").on(table.decidedAt).where(sql`decided_at IS NOT NULL`),
]);

// Separate, opaque review IDs keep the original case out of the blind queue.
// Retained evidence stays on its source. Never duplicate transcripts here.
export const moderationQualityReviews = pgTable("moderation_quality_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  userReportId: uuid("user_report_id").unique().references(()=>userReports.id,{onDelete:"cascade"}),
  postReportId: uuid("post_report_id").unique().references(()=>postReports.id,{onDelete:"cascade"}),
  directBanId: uuid("direct_ban_id").references(()=>bannedUsers.id,{onDelete:"cascade"}),
  bannedAt: timestamp("banned_at"),
  originalBy: uuid("original_by").references(()=>users.id,{onDelete:"set null"}),
  original: text("original").notNull(),
  selection: text("selection").notNull(),
  reversedBy: uuid("reversed_by").references(()=>users.id,{onDelete:"set null"}),
  appealId: uuid("appeal_id").references(()=>banAppeals.id,{onDelete:"set null"}),
  queuedAt: timestamp("queued_at",{withTimezone:true}).notNull().defaultNow(),
  stage: text("stage").notNull().default("pending"),
  assessedBy: uuid("assessed_by").references(()=>users.id,{onDelete:"set null"}),
  assessment: text("assessment"),
  rationale: text("rationale"),
  resolution: text("resolution"),
  instruction: text("instruction"),
  completion: text("completion"),
  priorResolution: jsonb("prior_resolution"),
}, table=>[
  unique("quality_direct_version").on(table.directBanId,table.bannedAt),
  index("quality_stage_idx").on(table.stage,table.queuedAt,table.id),
  check("quality_source",sql`num_nonnulls(user_report_id,post_report_id,direct_ban_id)=1 AND (direct_ban_id IS NULL)=(banned_at IS NULL)`),
]);

// One immutable approval clock per correction. Reassignment never restarts it.
export const moderationCorrections = pgTable("moderation_corrections", {
  id: uuid("id").primaryKey().defaultRandom(),
  reviewId: uuid("review_id").notNull(),
  kind: text("kind"),
  targetId: uuid("target_id"),
  ownerId: uuid("owner_id").references(()=>admins.userId,{onDelete:"set null"}),
  approvedBy: uuid("approved_by").references(()=>users.id,{onDelete:"set null"}),
  approvedAt: timestamp("approved_at",{withTimezone:true}).notNull().defaultNow(),
  revision: uuid("revision").notNull().defaultRandom(),
  executedBy: uuid("executed_by").references(()=>users.id,{onDelete:"set null"}),
  executedAt: timestamp("executed_at",{withTimezone:true}),
  penaltyVersion: timestamp("penalty_version"),
  penaltyExpiry: timestamp("penalty_expiry"),
  changes: jsonb("changes").notNull().default(sql`'[]'::jsonb`),
  addendum: text("addendum"),
  verifiedBy: uuid("verified_by").references(()=>users.id,{onDelete:"set null"}),
  verifiedAt: timestamp("verified_at",{withTimezone:true}),
  withdrawnAt: timestamp("withdrawn_at",{withTimezone:true}),
}, table=>[
  uniqueIndex("correction_open_review").on(table.reviewId).where(sql`verified_at IS NULL AND withdrawn_at IS NULL`),
  uniqueIndex("correction_open_target").on(table.targetId).where(sql`verified_at IS NULL AND withdrawn_at IS NULL AND kind <> 'addendum'`),
  index("correction_deadline").on(table.approvedAt).where(sql`verified_at IS NULL AND withdrawn_at IS NULL`),
  // Named by hand: see the note on LONG_FOREIGN_KEY_NAMES.
  foreignKey({ name: LONG_FOREIGN_KEY_NAMES.moderationCorrectionsReview, columns: [table.reviewId], foreignColumns: [moderationQualityReviews.id] }).onDelete("cascade"),
]);

// Only a short-lived digest of the existing signup budget cookie. Never a user field.
export const signupMarkers = pgTable("signup_markers", {
  userId: uuid("user_id").primaryKey().references(() => users.id, {onDelete:"cascade"}),
  digest: text("digest").notNull(),
  expiresAt: timestamp("expires_at", {withTimezone:true}).notNull(),
}, table => [
  index("signup_markers_digest_idx").on(table.digest),
  index("signup_markers_expiry_idx").on(table.expiresAt),
]);

// Private link to the source ban only while the report is open.
export const banEvasionReviews = pgTable("ban_evasion_reviews", {
  reportId: uuid("report_id").primaryKey().references(() => userReports.id, {onDelete:"cascade"}),
  banId: uuid("ban_id").notNull().references(() => bannedUsers.id, {onDelete:"cascade"}),
  bannedAt: timestamp("banned_at").notNull(),
});

export const moderationApprovals = pgTable("moderation_approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind:text("kind").notNull(),
  requestedBy:uuid("requested_by").references(()=>users.id,{onDelete:"set null"}),
  targets:uuid("targets").array().notNull(),
  reportId:uuid("report_id").references(()=>userReports.id,{onDelete:"set null"}),
  penaltyVersion:timestamp("penalty_version"),
  reason:text("reason").notNull(),
  createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
  expiresAt:timestamp("expires_at",{withTimezone:true}).notNull(),
  status:text("status").notNull().default("pending"),
  reviewedBy:uuid("reviewed_by").references(()=>users.id,{onDelete:"set null"}),
  reviewedAt:timestamp("reviewed_at",{withTimezone:true}),
  note:text("note"),
},table=>[
  check("approval_target_count",sql`cardinality(${table.targets}) BETWEEN 1 AND 200`),
  check("approval_distinct_reviewer",sql`${table.reviewedBy} IS DISTINCT FROM ${table.requestedBy} OR ${table.reviewedBy} IS NULL`),
  // Every column written as SQL: see the note on LONG_FOREIGN_KEY_NAMES. To
  // change this index, give it a new name.
  index("emergency_active_idx").on(sql`(targets[1])`,sql`expires_at`).where(sql`kind='emergency'`),
  index("approvals_queue_idx").on(table.status,table.createdAt),
  uniqueIndex("emergency_once").on(table.reportId).where(sql`kind='emergency'`),
]);

// Only source audit references and fixed event labels are retained here.
// Free-form investigation notes are private to eligible super admins.
export const staffAlerts = pgTable("staff_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Nullable: alerts about a staff member outlive their account (2026-12-22).
  moderatorId: uuid("moderator_id").references(()=>users.id,{onDelete:"set null"}),
  rule: text("rule").notNull(),
  scope: text("scope").notNull(),
  hits: integer("hits").notNull(),
  total: integer("total"),
  threshold: text("threshold").notNull(),
  events: jsonb("events").notNull(),
  revision: uuid("revision").notNull().defaultRandom(),
  openedAt: timestamp("opened_at",{withTimezone:true}).notNull().defaultNow(),
  lastAt: timestamp("last_at",{withTimezone:true}).notNull(),
  closedAt: timestamp("closed_at",{withTimezone:true}),
  reviewedBy: uuid("reviewed_by").references(()=>users.id,{onDelete:"set null"}),
  outcome: text("outcome"),
  note: text("note"),
}, table=>[
  uniqueIndex("staff_alerts_active").on(table.moderatorId,table.rule,table.scope).where(sql`closed_at IS NULL`),
  index("staff_alerts_history").on(table.moderatorId,table.rule,table.scope,table.closedAt),
]);

// One aggregate per lockdown. Keep the report if the acting account is erased.
export const adminLockdownIncidents = pgTable("admin_lockdown_incidents", {
  id: uuid("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
  until: timestamp("until", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  endedBy: uuid("ended_by").references(() => users.id, { onDelete: "set null" }),
  extensions: integer("extensions").notNull().default(0),
  moderators: integer("moderators").notNull(),
  sessions: integer("sessions").notNull(),
  pending: integer("pending").notNull(),
  blocked: jsonb("blocked").notNull().default({}),
  recentBlocks: timestamp("recent_blocks", { withTimezone: true }).array().notNull().default(sql`'{}'::timestamptz[]`),
  lastSpikeAt: timestamp("last_spike_at", { withTimezone: true }),
}, table => [
  index("admin_lockdown_started_idx").on(table.startedAt, table.id),
]);

export const incidentFollowUps = pgTable("incident_follow_ups", {
  highRisk: boolean("high_risk").notNull().default(false),
  id: uuid("id").primaryKey().defaultRandom(),
  incidentId: uuid("incident_id").notNull().references(() => adminLockdownIncidents.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  ownerId: uuid("owner_id").references(() => admins.id, { onDelete: "set null" }),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  revision: uuid("revision").notNull().defaultRandom(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
  outcome: text("outcome"),
}, table => [
  index("incident_follow_ups_incident_idx").on(table.incidentId),
  index("incident_follow_ups_due_idx").on(table.dueAt,table.id).where(sql`completed_at IS NULL`),
  // Every column written as SQL: see the note on LONG_FOREIGN_KEY_NAMES. To
  // change this index, give it a new name.
  uniqueIndex("incident_follow_ups_action_idx").on(sql`incident_id`,sql`lower(action)`).where(sql`completed_at IS NULL`),
]);

export const incidentFollowUpReviews = pgTable("incident_follow_up_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  taskId: uuid("task_id").notNull().references(() => incidentFollowUps.id, { onDelete: "cascade" }),
  submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  outcome: text("outcome").notNull(),
  decision: text("decision"),
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  note: text("note"),
}, table => [
  uniqueIndex("incident_follow_up_pending_idx").on(table.taskId).where(sql`decision IS NULL`),
  index("incident_follow_up_history_idx").on(table.taskId, table.submittedAt),
  check("incident_follow_up_independent", sql`submitted_by <> reviewed_by`),
  check("incident_follow_up_decision", sql`decision IN ('approve','changes')`),
]);

// The test ID also identifies its admin action. Erasing the actor's audit
// record must not reset the shared mail cooldown.
export const reviewerEmergencyTests = pgTable("reviewer_emergency_tests", {
  id: uuid("id").primaryKey(),
  recipientHash: text("recipient_hash").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().default(sql`statement_timestamp()`),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  receiptHash: text("receipt_hash"),
  receiptExpiresAt: timestamp("receipt_expires_at", { withTimezone: true }),
  receiptAttempts: integer("receipt_attempts").notNull().default(0),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "set null" }),
  outcome: text("outcome").notNull().default("unconfirmed"),
}, table => [
  index("emergency_test_time_idx").on(table.startedAt, table.id),
  check("emergency_test_result", sql`outcome IN ('unconfirmed','accepted','failed')`),
]);

export const reviewerEmergencies = pgTable("reviewer_emergencies", {
  id: uuid("id").primaryKey().defaultRandom(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  restoredAt: timestamp("restored_at", { withTimezone: true }),
}, table => [
  uniqueIndex("reviewer_emergency_open_idx").on(sql`(true)`).where(sql`restored_at IS NULL`),
  index("reviewer_emergency_start_idx").on(table.startedAt, table.id),
]);

export const reviewerEmergencyMail = pgTable("reviewer_emergency_mail", {
  emergencyId: uuid("emergency_id").notNull().references(() => reviewerEmergencies.id, { onDelete: "cascade" }),
  stage: text("stage").notNull(),
  recipientHash: text("recipient_hash").notNull(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  failures: integer("failures").notNull().default(0),
  lastFailedAt: timestamp("last_failed_at", { withTimezone: true }),
}, table => [
  primaryKey({ columns: [table.emergencyId, table.stage, table.recipientHash] }),
  check("reviewer_emergency_stage", sql`stage IN ('alert','reminder','recovery')`),
]);

export const reviewerShortageEvents = pgTable("reviewer_shortage_events", {
  id: serial("id").primaryKey(),
  episode: uuid("episode").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  level: text("level").notNull(),
  escalated: boolean("escalated").notNull(),
  eligible: integer("eligible").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).array().notNull().default(sql`'{}'::timestamptz[]`),
}, table => [
  check("reviewer_shortage_level", sql`level IN ('warning','critical','recovered')`),
]);

export const incidentReviewCoverage = pgTable("incident_review_coverage", {
  id: uuid("id").primaryKey().defaultRandom(),
  reviewId: uuid("review_id").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  covered: boolean("covered").notNull(),
}, table => [
  // Named by hand: see the note on LONG_FOREIGN_KEY_NAMES.
  foreignKey({ name: LONG_FOREIGN_KEY_NAMES.incidentReviewCoverageReview, columns: [table.reviewId], foreignColumns: [incidentFollowUpReviews.id] }).onDelete("cascade"),
  uniqueIndex("incident_coverage_open_idx").on(table.reviewId).where(sql`ended_at IS NULL`),
  index("incident_coverage_history_idx").on(table.reviewId, table.startedAt),
  check("incident_coverage_dates", sql`ended_at >= started_at`),
]);

export const adminLockdownAlerts = pgTable("admin_lockdown_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  incidentId: uuid("incident_id").notNull(),
  kind: text("kind").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  deadline: timestamp("deadline", { withTimezone: true }),
  ackDueAt: timestamp("ack_due_at", { withTimezone: true }),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  acknowledgedBy: uuid("acknowledged_by").references(() => users.id, { onDelete: "set null" }),
}, table => [
  // Named by hand: see the note on LONG_FOREIGN_KEY_NAMES.
  foreignKey({ name: LONG_FOREIGN_KEY_NAMES.adminLockdownAlertsIncident, columns: [table.incidentId], foreignColumns: [adminLockdownIncidents.id] }).onDelete("cascade"),
  index("admin_lockdown_pending_idx").on(table.ackDueAt, table.id)
    .where(sql`ack_due_at IS NOT NULL AND acknowledged_at IS NULL`),
  index("admin_lockdown_alert_time_idx").on(table.occurredAt, table.id),
  uniqueIndex("admin_lockdown_expiry_idx").on(table.incidentId).where(sql`kind='expired'`),
]);

// Admin action logs for audit trail
export const adminActionLogs = pgTable("admin_action_logs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  // Nullable: the log outlives the staff account that wrote it (2026-12-22).
  adminId: uuid("admin_id").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 50 }).notNull(), // ban_user, delete_post, delete_user, review_report
  targetType: varchar("target_type", { length: 20 }).notNull(), // user, post, report
  targetId: uuid("target_id").notNull(),
  details: jsonb("details").$type<Record<string, any>>(),
  ipAddress: text("ip_address"), // hashed IP for security
  createdAt: moderationTimestamp("created_at"),
}, (table) => [
  index("admin_action_logs_admin_id_idx").on(table.adminId),
  index("admin_action_logs_action_idx").on(table.action),
  index("admin_action_logs_target_action_idx").on(table.targetId,table.action),
  index("admin_action_logs_created_at_idx").on(table.createdAt),
]);

// Admin sessions (separate from regular user sessions, 24-hour duration)
export const adminSessions = pgTable("admin_sessions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  adminId: uuid("admin_id").notNull().references(() => admins.id, { onDelete: "cascade" }),
  sessionToken: text("session_token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Null until the second sign-in step is done: requireAdmin refuses such a session.
  secondStepAt: timestamp("second_step_at"),
  device: text("device"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  lastInteractionAt: timestamp("last_interaction_at", { withTimezone: true }),
}, (table) => [
  index("admin_sessions_admin_id_idx").on(table.adminId),
  index("admin_sessions_session_token_idx").on(table.sessionToken),
  index("admin_sessions_expires_at_idx").on(table.expiresAt),
]);

// Alerts survive sign-out. Recognition is scoped to one account and browser.
export const adminSignInAlerts = pgTable("admin_sign_in_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminId: uuid("admin_id").notNull().references(()=>admins.id,{onDelete:"cascade"}),
  sessionId: uuid("session_id").notNull().unique(),
  device: text("device"),
  backup: boolean("backup").notNull(),
  signedInAt: timestamp("signed_in_at",{withTimezone:true}).notNull().defaultNow(),
  browserHash: text("browser_hash"),
  outcome: text("outcome"),
  reviewedBy: uuid("reviewed_by").references(()=>users.id,{onDelete:"set null"}),
  reviewedAt: timestamp("reviewed_at",{withTimezone:true}),
}, table=>[
  index("admin_sign_in_browser_idx").on(table.adminId,table.browserHash),
  index("admin_sign_in_review_idx").on(table.outcome,table.signedInAt),
]);

// Admin backup codes for the second sign-in step: HMAC-SHA-256 with ADMIN_TWO_STEP_KEY, each usable once.
export const adminBackupCodes = pgTable("admin_backup_codes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  adminId: uuid("admin_id").notNull().references(() => admins.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("admin_backup_codes_admin_id_idx").on(table.adminId),
]);

// Admin password reset tokens
export const adminPasswordResetTokens = pgTable("admin_password_reset_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  adminId: uuid("admin_id").notNull().references(() => admins.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("admin_password_reset_tokens_admin_id_idx").on(table.adminId),
  index("admin_password_reset_tokens_token_idx").on(table.token),
  index("admin_password_reset_tokens_expires_at_idx").on(table.expiresAt),
]);

// User credentials for email-based authentication (password or passwordless)
export const userCredentials = pgTable("user_credentials", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash"), // nullable for passwordless-only accounts
  emailVerified: boolean("email_verified").default(false),
  verificationToken: varchar("verification_token", { length: 64 }).unique(),
  verificationTokenExpiresAt: timestamp("verification_token_expires_at"),
  passwordResetToken: varchar("password_reset_token", { length: 64 }).unique(),
  passwordResetTokenExpiresAt: timestamp("password_reset_token_expires_at"),
  failedLoginAttempts: integer("failed_login_attempts").default(0),
  lockedUntil: timestamp("locked_until"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("user_credentials_email_idx").on(table.email),
  index("user_credentials_user_id_idx").on(table.userId),
  index("user_credentials_verification_token_idx").on(table.verificationToken),
  index("user_credentials_password_reset_token_idx").on(table.passwordResetToken),
]);

// Magic link tokens for passwordless authentication
export const magicLinkTokens = pgTable("magic_link_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("magic_link_tokens_token_idx").on(table.token),
  index("magic_link_tokens_user_id_idx").on(table.userId),
  index("magic_link_tokens_expires_at_idx").on(table.expiresAt),
]);

// CSRF tokens - replaces in-memory storage
export const csrfTokens = pgTable("csrf_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 64 }).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("csrf_tokens_user_id_idx").on(table.userId),
  index("csrf_tokens_expires_at_idx").on(table.expiresAt),
]);

// Rate limiting - replaces in-memory storage for both HTTP and WebSocket rate limits
export const rateLimits = pgTable("rate_limits", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  key: varchar("key", { length: 255 }).notNull().unique(),
  count: integer("count").notNull().default(1),
  resetAt: timestamp("reset_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("rate_limits_key_idx").on(table.key),
  index("rate_limits_reset_at_idx").on(table.resetAt),
]);

// Bot users - track which users are bots
export const botUsers = pgTable("bot_users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  botType: varchar("bot_type", { length: 50 }).notNull(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("bot_users_bot_type_active_idx").on(table.botType, table.isActive),
]);

// Trivia questions - organized by interest and difficulty
export const triviaQuestions = pgTable("trivia_questions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  interest: varchar("interest", { length: 50 }).notNull(),
  difficulty: varchar("difficulty", { length: 10 }).notNull(),
  question: text("question").notNull(),
  correctAnswer: text("correct_answer").notNull(),
  wrongAnswers: jsonb("wrong_answers").$type<string[]>().notNull(),
  isActive: boolean("is_active").default(true),
  source: varchar("source", { length: 40 }),
  normalizedHash: varchar("normalized_hash", { length: 64 }),
  status: varchar("status", { length: 20 }).notNull().default('published'),
  lastServedAt: timestamp("last_served_at"),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  meta: jsonb("meta"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("trivia_questions_interest_difficulty_idx").on(table.interest, table.difficulty, table.isActive),
  index("trivia_questions_status_idx").on(table.status),
  index("trivia_questions_last_served_idx").on(table.lastServedAt),
  unique("trivia_questions_normalized_hash_uq").on(table.normalizedHash),
]);

// Trivia game sessions - track active and completed games
export const triviaGameSessions = pgTable("trivia_game_sessions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  currentDifficulty: varchar("current_difficulty", { length: 10 }).notNull().default('easy'),
  currentQuestionId: uuid("current_question_id").references(() => triviaQuestions.id),
  currentAnswerOrder: text("current_answer_order").array(),
  activeInterests: text("active_interests").array(),  // Filter questions by specific interests (null = use all user interests)
  score: integer("score").default(0),
  correctStreak: integer("correct_streak").default(0),
  totalQuestionsAnswered: integer("total_questions_answered").default(0),
  status: varchar("status", { length: 20 }).notNull().default('active'),
  startedAt: timestamp("started_at").defaultNow(),
  lastActivityAt: timestamp("last_activity_at").defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("trivia_game_sessions_user_status_idx").on(table.userId, table.status),
  index("trivia_game_sessions_last_activity_idx").on(table.lastActivityAt),
]);

// Trivia answers - record each answer for progression tracking
export const triviaAnswers = pgTable("trivia_answers", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  sessionId: uuid("session_id").notNull().references(() => triviaGameSessions.id, { onDelete: "cascade" }),
  questionId: uuid("question_id").notNull().references(() => triviaQuestions.id),
  userAnswer: text("user_answer").notNull(),
  isCorrect: boolean("is_correct").notNull(),
  difficultyAtTime: varchar("difficulty_at_time", { length: 10 }).notNull(),
  answeredAt: timestamp("answered_at").defaultNow(),
}, (table) => [
  index("trivia_answers_session_idx").on(table.sessionId),
]);

export const userQuestionHistory = pgTable("user_question_history", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  questionId: uuid("question_id").notNull().references(() => triviaQuestions.id, { onDelete: "cascade" }),
  timesSeen: integer("times_seen").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at").defaultNow(),
}, (table) => [
  unique("user_question_history_user_question_uq").on(table.userId, table.questionId),
  index("user_question_history_user_idx").on(table.userId),
]);

// ─── Trivia Duels (Phase 1) ──────────────────────────────────────────────
// All FKs reference users.id, which is immutable across the anonymous→registered
// upgrade, so duel history and rating carry over for free (spec §4.7).

export type DuelRules = {
  timerMs: number;
  basePoints: number;
  speedBonus: number;
  fullBonusMs: number;
};

export const duels = pgTable("duels", {
  // Null only on games created before the fair-play rollout.
  scoringRules: jsonb("scoring_rules").$type<DuelRules>(),
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  category: varchar("category", { length: 50 }),
  questionIds: text("question_ids").array().notNull(),
  challengerId: uuid("challenger_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  opponentId: uuid("opponent_id").references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 20 }).notNull().default('pending'),
  winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }),
  isBotOpponent: boolean("is_bot_opponent").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("duels_challenger_status_idx").on(table.challengerId, table.status),
  index("duels_opponent_status_idx").on(table.opponentId, table.status),
  index("duels_status_expires_idx").on(table.status, table.expiresAt),
]);

export const duelParticipants = pgTable("duel_participants", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  duelId: uuid("duel_id").notNull().references(() => duels.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  score: integer("score").notNull().default(0),
  finishedAt: timestamp("finished_at"),
  ratingBefore: integer("rating_before"),
  ratingAfter: integer("rating_after"),
  earnAttested: boolean("earn_attested").notNull().default(false), // verified from first reveal through all accepted answers
}, (table) => [
  unique("duel_participants_duel_user_uq").on(table.duelId, table.userId),
  index("duel_participants_user_idx").on(table.userId),
]);

export const duelAnswers = pgTable("duel_answers", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  duelId: uuid("duel_id").notNull().references(() => duels.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  questionId: uuid("question_id").notNull().references(() => triviaQuestions.id),
  selectedAnswer: text("selected_answer"),
  isCorrect: boolean("is_correct").notNull().default(false),
  serverRevealedAt: timestamp("server_revealed_at").notNull(),
  answeredAt: timestamp("answered_at"),
  pointsAwarded: integer("points_awarded").notNull().default(0),
}, (table) => [
  unique("duel_answers_duel_user_question_uq").on(table.duelId, table.userId, table.questionId),
]);

export const userGameStats = pgTable("user_game_stats", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  glickoRating: integer("glicko_rating").notNull().default(1500),
  glickoRd: integer("glicko_rd").notNull().default(350),
  glickoVolatility: real("glicko_volatility").notNull().default(0.06),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  draws: integer("draws").notNull().default(0),
  currentWinStreak: integer("current_win_streak").notNull().default(0),
  bestWinStreak: integer("best_win_streak").notNull().default(0),
  totalDuels: integer("total_duels").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ─── Trivia Badges ───────────────────────────────────────────────────────────
// Per-user-per-interest duel performance aggregates (spec:
// docs/superpowers/specs/2026-07-06-trivia-badges-design.md). Incremented in the
// duel settlement/expiry write path — human-vs-human duels only. Badge status is
// DERIVED at read time (server/badges.ts), never stored, so threshold changes
// and 30-day dormancy need no migration or scheduler.
export const userCategoryStats = pgTable("user_category_stats", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  interest: varchar("interest", { length: 50 }).notNull(),
  answerCount: integer("answer_count").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  duelsPlayed: integer("duels_played").notNull().default(0),
  lastQualifyingDuelAt: timestamp("last_qualifying_duel_at").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: "user_category_stats_pk", columns: [t.userId, t.interest] }),
]);

export type UserCategoryStats = typeof userCategoryStats.$inferSelect;

// ─── Beans Economy ───────────────────────────────────────────────────────────
export const beanTransactions = pgTable("bean_transactions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),
  reason: varchar("reason", { length: 20 }).notNull(),
  refType: varchar("ref_type", { length: 20 }).notNull(),
  refId: varchar("ref_id", { length: 64 }).notNull(),
  balanceAfter: integer("balance_after").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("bean_tx_user_idx").on(t.userId),
  index("bean_tx_user_reason_created_idx").on(t.userId, t.reason, t.createdAt),
  // In the table's column order (see the note on user_ratings_convo_uq).
  unique("bean_tx_idem_uq").on(t.userId, t.reason, t.refType, t.refId),
]);

// Apple App Attest registered device keys (Phase 2c). One row per attested key;
// a keyId is device-bound (globally unique). publicKey + signCount are extracted
// from the verified attestation and used to verify per-duel assertions.
export const appAttestKeys = pgTable("app_attest_keys", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyId: varchar("key_id", { length: 256 }).notNull(),
  publicKey: text("public_key").notNull(),
  signCount: integer("sign_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
}, (t) => [
  unique("app_attest_keys_key_id_uq").on(t.keyId),
  index("app_attest_keys_user_idx").on(t.userId),
]);

// One-time server-issued challenges binding an App Attest attestation to this user.
// Consumed (deleted) on register; short TTL.
export const appAttestChallenges = pgTable("app_attest_challenges", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  challenge: varchar("challenge", { length: 128 }).notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  unique("app_attest_challenges_challenge_uq").on(t.challenge),
  index("app_attest_challenges_user_idx").on(t.userId),
]);

export type AppAttestKey = typeof appAttestKeys.$inferSelect;
export type AppAttestChallenge = typeof appAttestChallenges.$inferSelect;

// Device tokens for push notifications (FCM)
export const deviceTokens = pgTable("device_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fcmToken: text("fcm_token").notNull().unique(),
  platform: varchar("platform", { length: 20 }).notNull(), // 'android', 'ios', or 'web'
  deviceInfo: jsonb("device_info").$type<{ os: string; osVersion: string | number }>(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("device_tokens_user_id_idx").on(table.userId),
  index("device_tokens_fcm_token_idx").on(table.fcmToken),
  index("device_tokens_active_idx").on(table.isActive),
]);

// SupportBot FAQ entries
export const supportFaqEntries = pgTable("support_faq_entries", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  category: varchar("category", { length: 50 }).notNull(),
  keywords: text("keywords").array().notNull(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("faq_category_idx").on(table.category, table.isActive),
]);

// SupportBot bug reports
export const supportBugReports = pgTable("support_bug_reports", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  status: varchar("status", { length: 20 }).default("pending"),
  priority: varchar("priority", { length: 20 }).default("medium"),
  adminNotes: text("admin_notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  resolvedAt: timestamp("resolved_at"),
}, (table) => [
  index("bug_reports_user_idx").on(table.userId),
  index("bug_reports_status_idx").on(table.status, table.createdAt),
]);

// SupportBot feature requests
export const supportFeatureRequests = pgTable("support_feature_requests", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  status: varchar("status", { length: 20 }).default("pending"),
  priority: varchar("priority", { length: 20 }).default("medium"),
  votes: integer("votes").default(0),
  adminNotes: text("admin_notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("feature_requests_user_idx").on(table.userId),
  index("feature_requests_status_idx").on(table.status, table.createdAt),
]);

// Enums and constants (definitions live in ./constants; re-exported here for server imports)
export { INTERESTS, DIFFICULTIES, TIERS, BEAN_REASONS, AGE_RANGES, GENDERS, LOCATIONS, COUNTRIES, BANGLADESH_DISTRICTS } from './constants';
export type { Country, City } from './constants';

export const BEAN_REF_TYPES = ['duel', 'pro'] as const;

// SupportBot enums
export const FAQ_CATEGORIES = ['account', 'features', 'privacy', 'technical', 'general'] as const;
export const BUG_REPORT_STATUSES = ['pending', 'in_progress', 'resolved', 'dismissed'] as const;
export const FEATURE_REQUEST_STATUSES = ['pending', 'under_review', 'planned', 'in_progress', 'completed', 'dismissed'] as const;
export const PRIORITY_LEVELS = ['low', 'medium', 'high', 'critical'] as const;

// Insert schemas
export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  lastActive: true,
  updatedAt: true,
  // Privileged entitlement fields — never client-settable. Set only via the
  // admin grant/revoke endpoints and the isPro-gated ghost-mode toggle, so a
  // future route that validates with this schema can't self-grant Pro.
  tier: true,
  proExpiresAt: true,
  showOnlineStatus: true,
  ghostMode: true,
  beanBalance: true,
});

export const insertUserInterestSchema = createInsertSchema(userInterests).omit({
  id: true,
});

export const insertPostSchema = createInsertSchema(posts).omit({
  id: true,
  createdAt: true,
  commentCount: true,
  likeCount: true,
});

export const insertPostCommentSchema = createInsertSchema(postComments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
  isRead: true,
});

export const insertAnonymousSessionSchema = createInsertSchema(anonymousSessions).omit({
  id: true,
  createdAt: true,
});

export const insertIgnoredUserSchema = createInsertSchema(ignoredUsers).omit({
  id: true,
  createdAt: true,
});

export const insertUserFavoriteSchema = createInsertSchema(userFavorites).omit({
  id: true,
  createdAt: true,
});

export const insertUserRatingSchema = createInsertSchema(userRatings).omit({
  id: true,
  submittedAt: true,
  processedAt: true,
}).extend({
  rating: z.number().min(1).max(5).int(),
});

export const insertUserReportSchema = createInsertSchema(userReports).omit({
  id: true,
  createdAt: true,
  reportTimestamp: true,
  reviewedAt: true,
});

export const insertPostReportSchema = createInsertSchema(postReports).omit({
  id: true,
  createdAt: true,
  reportTimestamp: true,
  reviewedAt: true,
});

export const insertReportEvidenceSchema = createInsertSchema(reportEvidence).omit({
  id: true,
  capturedAt: true,
});

export const insertModerationActionSchema = createInsertSchema(moderationActions).omit({
  id: true,
  createdAt: true,
});

export const insertAdminSchema = createInsertSchema(admins).omit({
  permissions: true,
  permissionRevision: true,
  suspendedAt: true,
  accessReviewDueAt: true,
  accessReviewPausedAt: true,
  lastPanelActivityAt: true,
  inactivityProtectedUntil: true,
  id: true,
  createdAt: true,
});

export const insertBannedUserSchema = createInsertSchema(bannedUsers).omit({
  id: true,
  bannedAt: true,
});

export const insertAdminActionLogSchema = createInsertSchema(adminActionLogs).omit({
  id: true,
  createdAt: true,
});

export const insertAdminSessionSchema = createInsertSchema(adminSessions).omit({
  id: true,
  createdAt: true,
});

export const insertAdminPasswordResetTokenSchema = createInsertSchema(adminPasswordResetTokens).omit({
  id: true,
  createdAt: true,
});

export const insertUserCredentialSchema = createInsertSchema(userCredentials).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMagicLinkTokenSchema = createInsertSchema(magicLinkTokens).omit({
  id: true,
  createdAt: true,
});

export const insertCsrfTokenSchema = createInsertSchema(csrfTokens).omit({
  id: true,
  createdAt: true,
});

export const insertRateLimitSchema = createInsertSchema(rateLimits).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertBotUserSchema = createInsertSchema(botUsers).omit({
  id: true,
  createdAt: true,
});

export const insertTriviaQuestionSchema = createInsertSchema(triviaQuestions)
  .omit({
    id: true,
    createdAt: true,
    source: true,
    normalizedHash: true,
    status: true,
    lastServedAt: true,
    tags: true,
    meta: true,
  })
  .extend({
    interest: z.enum(INTERESTS as unknown as [string, ...string[]]),
    difficulty: z.enum(DIFFICULTIES as unknown as [string, ...string[]]),
    question: z.string().min(10).max(500),
    correctAnswer: z.string().min(1).max(200),
    wrongAnswers: z.array(z.string().min(1).max(200)).length(3),
    isActive: z.boolean().optional().default(true),
    source: z.string().max(40).optional(),
    status: z.enum(['published', 'pending_review', 'rejected']).optional(),
    tags: z.array(z.string()).optional(),
    meta: z.any().optional(),
    normalizedHash: z.string().length(64).optional(),
  });

export const insertTriviaGameSessionSchema = createInsertSchema(triviaGameSessions).omit({
  id: true,
  startedAt: true,
  lastActivityAt: true,
});

export const insertTriviaAnswerSchema = createInsertSchema(triviaAnswers).omit({
  id: true,
  answeredAt: true,
});

export const insertDeviceTokenSchema = createInsertSchema(deviceTokens).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSupportFaqEntrySchema = createInsertSchema(supportFaqEntries).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSupportBugReportSchema = createInsertSchema(supportBugReports).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSupportFeatureRequestSchema = createInsertSchema(supportFeatureRequests).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertDuelSchema = createInsertSchema(duels).omit({ id: true, createdAt: true, completedAt: true });
export const insertDuelParticipantSchema = createInsertSchema(duelParticipants).omit({ id: true });
export const insertDuelAnswerSchema = createInsertSchema(duelAnswers).omit({ id: true });
export const insertUserGameStatsSchema = createInsertSchema(userGameStats).omit({ updatedAt: true });

// Trivia question management schemas
// `isActive` is re-declared WITHOUT the insert-time default: Zod 4 applies a
// default even inside an optional field, so a bare `.partial()` would turn every
// update into `isActive: true` and silently re-activate a deactivated question.
export const updateTriviaQuestionSchema = insertTriviaQuestionSchema
  .partial()
  .extend({ isActive: z.boolean().optional() });

export const bulkTriviaQuestionsSchema = z.object({
  questions: z.array(insertTriviaQuestionSchema).min(1).max(100),
});

export const triviaQuestionFiltersSchema = z.object({
  interest: z.enum(INTERESTS as unknown as [string, ...string[]]).optional(),
  difficulty: z.enum(DIFFICULTIES as unknown as [string, ...string[]]).optional(),
  isActive: z.enum(['true', 'false', 'all']).optional().default('all'),
  status: z.enum(['published', 'pending_review', 'rejected']).optional(),
  page: z.string().optional().default('1'),
  limit: z.string().optional().default('50'),
});

// Types
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type UpsertUser = typeof users.$inferInsert;
export type UserInterest = typeof userInterests.$inferSelect;
export type InsertUserInterest = z.infer<typeof insertUserInterestSchema>;
export type Post = typeof posts.$inferSelect;
export type InsertPost = z.infer<typeof insertPostSchema>;
export type PostLike = typeof postLikes.$inferSelect;
export type PostComment = typeof postComments.$inferSelect;
export type InsertPostComment = z.infer<typeof insertPostCommentSchema>;
export type Message = typeof messages.$inferSelect;
/** What a reply shows of the message it answers. Built by the server from the stored original. */
export type MessageReplyPreview = {
  id: string;
  senderId: string;
  /** One line of the original, cut short; empty for a voice message. */
  preview: string;
  kind: 'text' | 'voice';
};
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type AnonymousSession = typeof anonymousSessions.$inferSelect;
export type InsertAnonymousSession = z.infer<typeof insertAnonymousSessionSchema>;
export type IgnoredUser = typeof ignoredUsers.$inferSelect;
export type InsertIgnoredUser = z.infer<typeof insertIgnoredUserSchema>;
export type UserFavorite = typeof userFavorites.$inferSelect;
export type InsertUserFavorite = z.infer<typeof insertUserFavoriteSchema>;
export type UserRating = typeof userRatings.$inferSelect;
export type InsertUserRating = z.infer<typeof insertUserRatingSchema>;
export type UserReport = typeof userReports.$inferSelect;
export type InsertUserReport = z.infer<typeof insertUserReportSchema>;
export type PostReport = typeof postReports.$inferSelect;
export type InsertPostReport = z.infer<typeof insertPostReportSchema>;
export type ReportEvidence = typeof reportEvidence.$inferSelect;
export type InsertReportEvidence = z.infer<typeof insertReportEvidenceSchema>;
export type ModerationAction = typeof moderationActions.$inferSelect;
export type InsertModerationAction = z.infer<typeof insertModerationActionSchema>;
export type Admin = typeof admins.$inferSelect;
export type InsertAdmin = z.infer<typeof insertAdminSchema>;
export type BannedUser = typeof bannedUsers.$inferSelect;
export type InsertBannedUser = z.infer<typeof insertBannedUserSchema>;
export type AdminActionLog = typeof adminActionLogs.$inferSelect;
export type InsertAdminActionLog = z.infer<typeof insertAdminActionLogSchema>;
export type AdminSession = typeof adminSessions.$inferSelect;
export type InsertAdminSession = z.infer<typeof insertAdminSessionSchema>;
export type AdminPasswordResetToken = typeof adminPasswordResetTokens.$inferSelect;
export type InsertAdminPasswordResetToken = z.infer<typeof insertAdminPasswordResetTokenSchema>;
export type UserCredential = typeof userCredentials.$inferSelect;
export type InsertUserCredential = z.infer<typeof insertUserCredentialSchema>;
export type MagicLinkToken = typeof magicLinkTokens.$inferSelect;
export type InsertMagicLinkToken = z.infer<typeof insertMagicLinkTokenSchema>;
export type CsrfToken = typeof csrfTokens.$inferSelect;
export type InsertCsrfToken = z.infer<typeof insertCsrfTokenSchema>;
export type RateLimit = typeof rateLimits.$inferSelect;
export type InsertRateLimit = z.infer<typeof insertRateLimitSchema>;
export type BotUser = typeof botUsers.$inferSelect;
export type InsertBotUser = z.infer<typeof insertBotUserSchema>;
export type TriviaQuestion = typeof triviaQuestions.$inferSelect;
export type InsertTriviaQuestion = z.infer<typeof insertTriviaQuestionSchema>;
export type UserQuestionHistory = typeof userQuestionHistory.$inferSelect;
export type TriviaGameSession = typeof triviaGameSessions.$inferSelect;
export type InsertTriviaGameSession = z.infer<typeof insertTriviaGameSessionSchema>;
export type TriviaAnswer = typeof triviaAnswers.$inferSelect;
export type InsertTriviaAnswer = z.infer<typeof insertTriviaAnswerSchema>;
export type DeviceToken = typeof deviceTokens.$inferSelect;
export type InsertDeviceToken = z.infer<typeof insertDeviceTokenSchema>;
export type SupportFaqEntry = typeof supportFaqEntries.$inferSelect;
export type InsertSupportFaqEntry = z.infer<typeof insertSupportFaqEntrySchema>;
export type SupportBugReport = typeof supportBugReports.$inferSelect;
export type InsertSupportBugReport = z.infer<typeof insertSupportBugReportSchema>;
export type SupportFeatureRequest = typeof supportFeatureRequests.$inferSelect;
export type InsertSupportFeatureRequest = z.infer<typeof insertSupportFeatureRequestSchema>;
export type Duel = typeof duels.$inferSelect;
export type InsertDuel = z.infer<typeof insertDuelSchema>;
export type DuelParticipant = typeof duelParticipants.$inferSelect;
export type InsertDuelParticipant = z.infer<typeof insertDuelParticipantSchema>;
export type DuelAnswer = typeof duelAnswers.$inferSelect;
export type InsertDuelAnswer = z.infer<typeof insertDuelAnswerSchema>;
export type UserGameStats = typeof userGameStats.$inferSelect;
export type InsertUserGameStats = z.infer<typeof insertUserGameStatsSchema>;
export type BeanTransaction = typeof beanTransactions.$inferSelect;

export const createDuelRequestSchema = z.object({
  category: z.string().max(50).optional(),
  opponentId: z.string().uuid().optional(),
  allowBot: z.boolean().optional().default(true),
  // Force a practice duel against the DuelBot, skipping matchmaking entirely
  // (allowBot merely PERMITS the bot as a last-resort fallback).
  vsBot: z.boolean().optional().default(false),
});
export const submitAnswerRequestSchema = z.object({
  questionId: z.string().uuid(),
  selectedAnswer: z.string().max(500),
});

export const redeemProSchema = z.object({
  plan: z.enum(['day', 'month', 'year']),
  idempotencyKey: z.string().min(1).max(64),
});

// POST /api/attestation/ios/register body. The challenge endpoint takes no body.
export const appAttestRegisterSchema = z.object({
  keyId: z.string().min(1).max(256),
  attestation: z.string().min(1),     // base64 CBOR attestation object
  challenge: z.string().min(1).max(128),
});

// AGE_RANGES, GENDERS, LOCATIONS, COUNTRIES, Country, City — re-exported at top of file from ./constants

// City coordinates for GPS spoofing (lat, lng)
export const CITY_COORDINATES: Record<string, { latitude: number; longitude: number }> = {
  // United States
  "New York City": { latitude: 40.7128, longitude: -74.0060 },
  "Los Angeles": { latitude: 34.0522, longitude: -118.2437 },
  "Chicago": { latitude: 41.8781, longitude: -87.6298 },
  "San Francisco": { latitude: 37.7749, longitude: -122.4194 },
  "Boston": { latitude: 42.3601, longitude: -71.0589 },
  "Seattle": { latitude: 47.6062, longitude: -122.3321 },
  "Miami": { latitude: 25.7617, longitude: -80.1918 },
  "Austin": { latitude: 30.2672, longitude: -97.7431 },
  "Denver": { latitude: 39.7392, longitude: -104.9903 },
  
  // United Kingdom
  "London": { latitude: 51.5074, longitude: -0.1278 },
  "Manchester": { latitude: 53.4808, longitude: -2.2426 },
  "Edinburgh": { latitude: 55.9533, longitude: -3.1883 },
  "Birmingham": { latitude: 52.4862, longitude: -1.8904 },
  
  // India
  "Mumbai": { latitude: 19.0760, longitude: 72.8777 },
  "Delhi": { latitude: 28.7041, longitude: 77.1025 },
  "Bangalore": { latitude: 12.9716, longitude: 77.5946 },
  "Hyderabad": { latitude: 17.3850, longitude: 78.4867 },
  "Kolkata": { latitude: 22.5726, longitude: 88.3639 },
  "Chennai": { latitude: 13.0827, longitude: 80.2707 },
  
  // Canada
  "Toronto": { latitude: 43.6532, longitude: -79.3832 },
  "Vancouver": { latitude: 49.2827, longitude: -123.1207 },
  "Montreal": { latitude: 45.5017, longitude: -73.5673 },
  "Calgary": { latitude: 51.0447, longitude: -114.0719 },
  
  // Brazil
  "São Paulo": { latitude: -23.5505, longitude: -46.6333 },
  "Rio de Janeiro": { latitude: -22.9068, longitude: -43.1729 },
  "Brasília": { latitude: -15.8267, longitude: -47.9218 },
  "Salvador": { latitude: -12.9714, longitude: -38.5014 },
  
  // Mexico
  "Mexico City": { latitude: 19.4326, longitude: -99.1332 },
  "Guadalajara": { latitude: 20.6597, longitude: -103.3496 },
  "Monterrey": { latitude: 25.6866, longitude: -100.3161 },
  
  // Philippines
  "Metro Manila": { latitude: 14.5995, longitude: 120.9842 },
  "Cebu City": { latitude: 10.3157, longitude: 123.8854 },
  "Davao City": { latitude: 7.1907, longitude: 125.4553 },
  "Quezon City": { latitude: 14.6760, longitude: 121.0437 },
  
  // Australia
  "Sydney": { latitude: -33.8688, longitude: 151.2093 },
  "Melbourne": { latitude: -37.8136, longitude: 144.9631 },
  "Brisbane": { latitude: -27.4698, longitude: 153.0251 },
  "Perth": { latitude: -31.9505, longitude: 115.8605 },
  
  // Bangladesh
  "Dhaka": { latitude: 23.8103, longitude: 90.4125 },
  "Chattogram": { latitude: 22.3569, longitude: 91.7832 },
  "Sylhet": { latitude: 24.8949, longitude: 91.8687 },
  "Rajshahi": { latitude: 24.3745, longitude: 88.6042 },
  "Khulna": { latitude: 22.8456, longitude: 89.5403 },
  "Barisal": { latitude: 22.7010, longitude: 90.3535 }
};

// BANGLADESH_DISTRICTS — re-exported at top of file from ./constants

// Extended types for API responses
export type UserWithInterests = User & {
  locationVersion?: string;
  newAccountPostLimit?: number;
  interests: string[];
  /** For installed apps only; new code shows `distanceBand`. */
  distance?: number | null;
  distanceBand?: "under10" | "under50" | "under100" | "over100" | null;
  /** People list only: near the viewer, or added because few people are. */
  section?: "nearby" | "around";
  matchPercentage?: number;
  primaryBadge?: string | null;
  badgeCount?: number;
};

export type PostWithAuthor = Post & {
  likedByMe?: boolean;
  author: Omit<User, "ageAttestedAt" | "joinedVia" | "signupIpHash">;
  distance?: number;
};

export type MessageWithSender = Message & {
  sender: User;
};

export type Conversation = {
  otherUser: User;
  lastMessage: Message;
  unreadCount: number;
  distance?: number;
  isFavorite?: boolean;
};

// Admin-specific constants
export const ADMIN_ROLES = ["super_admin", "moderator"] as const;
export type AdminRole = typeof ADMIN_ROLES[number];

export const REPORT_STATUSES = ["pending", "reviewed", "dismissed"] as const;
export type ReportStatus = typeof REPORT_STATUSES[number];

export const MODERATION_ACTION_TYPES = ["warn", "restrict", "ban"] as const;
export type ModerationActionType = typeof MODERATION_ACTION_TYPES[number];

export const MODERATION_SOURCES = ["admin", "auto"] as const;
export type ModerationSource = typeof MODERATION_SOURCES[number];

export const REPORT_CONTEXT_TYPES = ["profile", "conversation"] as const;
export type ReportContextType = typeof REPORT_CONTEXT_TYPES[number];

// ── Joining rule (who may create an account) ────────────────────────────────
export const JOIN_RULES = ["open", "code", "nearby", "nearby_or_code"] as const;
export type JoinRule = typeof JOIN_RULES[number];
export type JoinVia = "open" | "code" | "nearby";
export const JOIN_RADIUS_MIN_M = 200;
export const JOIN_RADIUS_MAX_M = 100_000;

export const ruleUsesLocation = (rule: JoinRule): boolean => rule === "nearby" || rule === "nearby_or_code";
export const ruleUsesCode = (rule: JoinRule): boolean => rule === "code" || rule === "nearby_or_code";

const VENUE_FIELDS = ["venueName", "latitude", "longitude", "radiusMeters"] as const;

export const joinPolicySchema = z
  .object({
    rule: z.enum(JOIN_RULES),
    venueName: z.string().trim().min(1).max(60).nullable().default(null),
    latitude: z.number().min(-90).max(90).nullable().default(null),
    longitude: z.number().min(-180).max(180).nullable().default(null),
    radiusMeters: z.number().int().min(JOIN_RADIUS_MIN_M).max(JOIN_RADIUS_MAX_M).nullable().default(null),
  })
  .superRefine((policy, ctx) => {
    if (!ruleUsesLocation(policy.rule)) return;
    for (const field of VENUE_FIELDS) {
      if (policy[field] === null) {
        ctx.addIssue({ code: "custom", path: [field], message: "Required when the rule involves being nearby" });
      }
    }
  });
export type JoinPolicy = z.infer<typeof joinPolicySchema>;
/** What newcomers may see. Venue coordinates are admin-only. */
export type PublicJoinPolicy = Pick<JoinPolicy, "rule" | "venueName" | "radiusMeters">;

// ── Server identity ("about this server") ───────────────────────────────────
// Stored in server_settings under the key 'identity'; published by GET /api/server-info.
// Every field is optional: blank text is stored as null.
const identityText = (max: number) =>
  z.string().trim().max(max).nullable().default(null).transform((v) => (v ? v : null));

export const serverIdentitySchema = z.object({
  name: identityText(60),
  operatorName: identityText(80),
  operatorContact: identityText(200),
});
export type ServerIdentity = z.infer<typeof serverIdentitySchema>;

/** The body of GET /api/server-info. */
export type ServerInfo = {
  software: "coffeeshop";
  apiVersion: number;
  name: string;
  operator: { name: string | null; contact: string | null };
  join: PublicJoinPolicy;
  features: { pushProjectId: string | null; beanEarning: boolean; voiceNotes: boolean };
  /** `source`: where this server's source code can be read (an https address), or null. */
  links: { terms: string; privacy: string; childSafety: string; source: string | null };
};

export const ADMIN_ACTIONS = [
  "view_incident_follow_ups",
  "view_incident_follow_up_reviews",
  "view_incident_review_turnaround",
  "confirm_reviewer_emergency_mail",
  "test_reviewer_emergency_mail",
  "view_reviewer_readiness",
  "view_incident_weekly_reviews",
  "create_incident_follow_up",
  "update_incident_follow_up",
  "complete_incident_follow_up",
  "submit_incident_follow_up",
  "review_incident_follow_up",
  "acknowledge_lockdown_alert",
  "view_lockdown_incident",
  "start_admin_lockdown",
  "extend_admin_lockdown",
  "end_admin_lockdown",
  "view_security_audit",
  "export_security_audit",
  "view_moderator_accountability",
  "request_approval",
  "view_approval",
  "decide_approval",
  "change_moderator_access",
  "review_moderator_access",
  "request_sensitive_access",
  "decide_sensitive_access",
  "grant_temporary_access",
  "revoke_temporary_access",
  "manage_moderator_sessions",
  "review_admin_sign_in",
  "emergency_hold",
  "view_staff_alerts",
  "view_staff_alert",
  "resolve_staff_alert",
  "set_staff_thresholds",
  "set_review_trend_thresholds",
  "view_review_trend_threshold_history",
  "view_quality_review",
  "assess_quality_review",
  "resolve_quality_review",
  "execute_correction",
  "claim_report",
  "renew_report",
  "release_report",
  "escalate_report",
  "ban_user",
  "unban_user",
  "delete_user",
  "delete_post",
  "review_report",
  "dismiss_report",
  "review_post_report",
  "dismiss_post_report",
  "warn_user",
  "restrict_user",
  "suspend_user",
  "pause_feature",
  "resume_feature",
  "request_local_summary",
] as const;
export type AdminAction = typeof ADMIN_ACTIONS[number];

/** A whole user row as it may leave the server: the hashed sign-up IP is never sent. */
export type UserWithoutNetwork = Omit<User, "signupIpHash">;

// Admin-specific extended types
export type UserReportWithUsers = UserReport & {
  reporter: UserWithoutNetwork;
  reportedUser: User;
  reviewedByUser?: User;
};

export type PostReportWithDetails = PostReport & {
  reporter: Pick<User, "id" | "username">;
  post: {
    id: string;
    content: string | null;
    createdAt: Date | null;
    deleted: boolean;
    author: Pick<User, "username" | "averageRating"> & { id: string | null };
  };
  reviewedByUser?: User;
};

export type PostWithAuthorAndAdmin = Post & {
  author: User;
  canDelete?: boolean;
};

export type UserWithAdminInfo = User & {
  isAdmin?: boolean;
  adminRole?: AdminRole;
  isBanned?: boolean;
  banInfo?: BannedUser;
};

// SupportBot extended types
export type SupportBugReportWithUser = SupportBugReport & {
  user: User;
};

export type SupportFeatureRequestWithUser = SupportFeatureRequest & {
  user: User;
};

export type PostCommentWithAuthor = PostComment & {
  author: UserWithoutNetwork;
};

export const ghostModeSchema = z.object({ enabled: z.boolean() });
