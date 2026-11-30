-- Drop the vestigial Replit Auth session store.
--
-- The "sessions" table (connect-pg-simple format: sid/sess/expire) was created by
-- a Replit Auth scaffold and is no longer used. GeoWhisper manages its own sessions
-- with opaque server-side tokens in the `anonymous_sessions` and `admin_sessions`
-- tables (see server/routes.ts and server/adminRoutes.ts), and does not run
-- express-session / connect-pg-simple.
--
-- Safe to apply: nothing in the application reads or writes this table.
-- `npm run db:push` will also detect the removed table and offer to drop it.

DROP TABLE IF EXISTS "sessions";
