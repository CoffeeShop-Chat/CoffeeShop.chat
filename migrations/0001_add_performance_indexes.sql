-- Add performance indexes for hot query paths

-- Users table: location-based queries and active user filtering
CREATE INDEX IF NOT EXISTS "users_location_idx" ON "users" ("latitude", "longitude");
CREATE INDEX IF NOT EXISTS "users_last_active_idx" ON "users" ("last_active");

-- User interests: faster interest-based matching
CREATE INDEX IF NOT EXISTS "user_interests_user_id_idx" ON "user_interests" ("user_id");
CREATE INDEX IF NOT EXISTS "user_interests_interest_idx" ON "user_interests" ("interest");

-- Posts: location-based feed queries
CREATE INDEX IF NOT EXISTS "posts_location_idx" ON "posts" ("latitude", "longitude");
CREATE INDEX IF NOT EXISTS "posts_created_at_idx" ON "posts" ("created_at");

-- Messages: conversation queries and unread message counts
CREATE INDEX IF NOT EXISTS "messages_sender_receiver_idx" ON "messages" ("sender_id", "receiver_id");
CREATE INDEX IF NOT EXISTS "messages_receiver_read_idx" ON "messages" ("receiver_id", "is_read");
CREATE INDEX IF NOT EXISTS "messages_created_at_idx" ON "messages" ("created_at");

-- Ignored users: faster lookups when filtering conversations
CREATE INDEX IF NOT EXISTS "ignored_users_user_id_idx" ON "ignored_users" ("user_id");
CREATE INDEX IF NOT EXISTS "ignored_users_composite_idx" ON "ignored_users" ("user_id", "ignored_user_id");
