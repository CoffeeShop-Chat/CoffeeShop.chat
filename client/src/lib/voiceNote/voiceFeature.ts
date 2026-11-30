/**
 * Voice notes ship OFF at launch (Phase 1) — the only grantor (a completed fiat
 * payment) doesn't exist yet. Enabled only when VITE_ENABLE_VOICE_NOTES === "true".
 */
export function isVoiceNotesEnabled(): boolean {
  return import.meta.env.VITE_ENABLE_VOICE_NOTES === "true";
}
