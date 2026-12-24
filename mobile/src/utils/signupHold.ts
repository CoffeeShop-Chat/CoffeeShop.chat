// Sign-up refused for a reason that is not the person's fault: every place is
// taken, or their network address has used this hour's allowance. Pure helpers
// (no native imports) for the hold panel and the early notice. Mirrors
// client/src/lib/signupHold.ts on the web.

export type RefusalKind = 'full' | 'network';

/** Seconds to wait before the next automatic try when the server names none. */
export const DEFAULT_RETRY_SECONDS = 60;

export const TABLES_FULL_NOTICE =
  "All tables are full right now. Carry on — we'll seat you as soon as one opens.";

/**
 * Which hold panel an error from POST /api/users/anonymous calls for, or null
 * for every other error. Duck-typed: only what the server said matters. An
 * older server sends no code on its per-address limit, so that refusal stays
 * on the existing alert there.
 */
export function refusalKind(error: unknown): RefusalKind | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const {status, code} = error as {status?: unknown; code?: unknown};
  if (status === 503 && code === 'SIGNUP_BUSY') {
    return 'full';
  }
  if (status === 429 && code === 'SIGNUP_NETWORK_LIMIT') {
    return 'network';
  }
  return null;
}

/** 42 → "0:42". */
export function formatCountdown(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The LocationSelector option the person picked, in its own words, for the "kept" row. */
export function locationChoiceLabel(location: {type: 'gps' | 'city' | 'none'} | null | undefined): string {
  if (location?.type === 'gps') {
    return 'Use GPS Location';
  }
  if (location?.type === 'city') {
    return 'Select Country & City';
  }
  return 'No Location (Browse All)';
}
