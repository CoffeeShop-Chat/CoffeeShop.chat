/**
 * App feature flags (mobile). Voice notes ship OFF at launch (Phase 1) — the only
 * grantor (a completed fiat payment) doesn't exist yet. Flip to true in Phase 2.
 * Follows the module-const config pattern in services/apiClient.ts.
 */
export const VOICE_NOTES_ENABLED = false;
