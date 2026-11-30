/**
 * Local-dev server targeting (single source — apiClient AND WebSocketContext
 * both consume this; never duplicate these literals elsewhere).
 *
 * Release builds ALWAYS hit production regardless of these values.
 * To test a dev build against a local server:
 *   1. Set USE_PRODUCTION_SERVER = false
 *   2. Start the server on DEV_SERVER_PORT (repo root):
 *        PORT=5001 INVITE_GATE_ENABLED=true npm run dev
 *   (Android emulator reaches the host as 10.0.2.2; iOS simulator as localhost.)
 * Revert before committing — dev builds default to production on purpose so
 * an unconfigured checkout behaves like the shipped app.
 */
export const USE_PRODUCTION_SERVER = true;
export const DEV_SERVER_PORT = 5001;
