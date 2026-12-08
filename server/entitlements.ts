import type { User } from "@shared/schema";

/**
 * Is the user currently a paying Pro? Tier must be 'pro' AND not expired.
 * For the public **badge** only — feature gates must use hasProAccess() so they
 * honor the FREE_PRO_UNTIL launch window.
 */
export function isPro(
  user: Pick<User, "tier" | "proExpiresAt">,
  now: Date = new Date(),
): boolean {
  return user.tier === "pro" && !!user.proExpiresAt && user.proExpiresAt.getTime() > now.getTime();
}

/**
 * Launch-window override: when FREE_PRO_UNTIL (ISO-8601) is set to a future
 * instant, every user is treated as having Pro *feature access* for free.
 * Unset / empty / unparseable / past => false (fail-safe OFF). Does NOT make
 * isPro() true (the badge stays honest) — see hasProAccess().
 */
export function isFreeProWindowActive(now: Date = new Date()): boolean {
  const raw = process.env.FREE_PRO_UNTIL;
  if (!raw) return false;
  const end = Date.parse(raw);
  if (Number.isNaN(end)) return false;
  return end > now.getTime();
}

/**
 * Does the user get Pro *features* right now? True if they are real Pro OR the
 * free-Pro launch window is active. Use this for self/feature gates (ghost mode,
 * own-user effective entitlement). Do NOT use it for the public badge — that
 * stays on isPro().
 */
export function hasProAccess(
  user: Pick<User, "tier" | "proExpiresAt">,
  now: Date = new Date(),
): boolean {
  return isPro(user, now) || isFreeProWindowActive(now);
}

/**
 * The Pro view to serialize into a user's OWN payload. While the launch window
 * is active, a non-real-Pro user is presented as Pro until the window end, so
 * clients unlock Pro UI — without mutating the DB row. Real Pro users keep their
 * real expiry. Use ONLY for own-user serialization (sanitizeCurrentUser), never
 * for other-user payloads.
 */
export function effectiveSelfEntitlement(
  user: Pick<User, "tier" | "proExpiresAt">,
  now: Date = new Date(),
): { tier: "free" | "pro"; proExpiresAt: Date | null; isPro: boolean } {
  if (isPro(user, now)) {
    return { tier: "pro", proExpiresAt: user.proExpiresAt ?? null, isPro: true };
  }
  // Window branch: parse FREE_PRO_UNTIL once (guarded — same checks as
  // isFreeProWindowActive) so we present effective Pro until the window end.
  const raw = process.env.FREE_PRO_UNTIL;
  const end = raw ? Date.parse(raw) : NaN;
  if (!Number.isNaN(end) && end > now.getTime()) {
    return { tier: "pro", proExpiresAt: new Date(end), isPro: true };
  }
  return { tier: user.tier as "free" | "pro", proExpiresAt: user.proExpiresAt ?? null, isPro: false };
}

/** Whether this server offers voice notes at all. Phase 1: off for everyone.
 *  Published as features.voiceNotes by GET /api/server-info. Typed as boolean
 *  (not the literal false) so callers do not narrow it away. */
export const VOICE_NOTES_AVAILABLE: boolean = false;

/**
 * Does the user have access to voice notes? Phase 1: always false — voice ships
 * disabled because the only grantor (a completed fiat payment) does not exist yet.
 * Deliberately NOT gated on isPro()/hasProAccess(): in Phase 2 this will check a
 * payment-derived `voiceUnlocked` entitlement, not Pro-ness. See spec §7.2 / §4a.
 */
export function hasVoiceAccess(_user: Pick<User, "id">): boolean {
  return VOICE_NOTES_AVAILABLE;
}
