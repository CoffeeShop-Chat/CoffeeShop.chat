/**
 * Local-dev server targeting. Read by services/serverStore.ts ONLY, which turns
 * it into DEFAULT_SERVER — never read these values, or repeat these literals,
 * anywhere else.
 *
 * Release builds ALWAYS default to production regardless of these values.
 * To test a dev build against a local server:
 *   1. Set USE_PRODUCTION_SERVER = false
 *   2. Start the server on DEV_SERVER_PORT (repo root):
 *        PORT=5001 INVITE_GATE_ENABLED=true npm run dev
 *   (Android emulator reaches the host as 10.0.2.2; iOS simulator as localhost.)
 * Revert before committing — dev builds default to production on purpose so
 * an unconfigured checkout behaves like the shipped app (serverStore.test.ts
 * fails if this is committed as false).
 *
 * This sets the DEFAULT only. A server chosen in the app is saved on the device
 * and wins over it until the default is chosen again or the app's data is cleared.
 */
export const USE_PRODUCTION_SERVER = true;
export const DEV_SERVER_PORT = 5001;
