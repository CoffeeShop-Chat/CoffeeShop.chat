// Sign-up refused for a reason that is not the visitor's fault: every place is
// taken, or their network address has used this hour's allowance. Pure helpers
// for the hold screen and the early notice; unit-tested in
// tests/unit/signupHold.test.ts.

export type RefusalKind = "full" | "network";

/**
 * Which hold screen an error from POST /api/users/anonymous calls for, or
 * null for every other error. Duck-typed on purpose: it must not depend on
 * the error's class, only on what the server said.
 */
export function refusalKind(error: unknown): RefusalKind | null {
  if (!error || typeof error !== "object") return null;
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (status === 503 && code === "SIGNUP_BUSY") return "full";
  if (status === 429 && code === "SIGNUP_NETWORK_LIMIT") return "network";
  return null;
}

/** 42 → "0:42". */
export function formatCountdown(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export type LocationChoice = { opt: "a" | "b" | "c"; label: string };

/** The Location-step option the visitor picked, for the "kept" row. */
export function choiceLabel(payload: {
  latitude?: number | null;
  longitude?: number | null;
  country?: string | null;
  city?: string | null;
}): LocationChoice {
  if (typeof payload.latitude === "number") return { opt: "a", label: "Allow location" };
  if (payload.country || payload.city) return { opt: "b", label: "Pick a city" };
  return { opt: "c", label: "Anywhere on earth" };
}

/** Never rejects: anything but an explicit yes means "show no notice". */
export async function fetchSignupFull(): Promise<boolean> {
  try {
    const res = await fetch("/api/signup/status", { cache: "no-store" });
    if (!res.ok) return false;
    const data: unknown = await res.json();
    return !!data && typeof data === "object" && (data as { full?: unknown }).full === true;
  } catch {
    return false;
  }
}
