// Joining rule — everything the web client knows about it. Pure helpers are
// unit-tested in tests/unit/clientJoinPolicy.test.ts.
//
// Types only from @shared/schema: a value import would drag Drizzle into the
// browser bundle, so the rule list is repeated here and checked by `satisfies`.
import type { JoinPolicy, JoinRule, PublicJoinPolicy } from "@shared/schema";

const RULES = ["open", "code", "nearby", "nearby_or_code"] as const satisfies readonly JoinRule[];

/** What the sign-up carries to prove it may create an account. */
export type JoinPass = { inviteCode?: string; joinLatitude?: number; joinLongitude?: number };

/** Used whenever the rule cannot be loaded or makes no sense: require a code. */
export const FAIL_CLOSED_POLICY: PublicJoinPolicy = { rule: "code", venueName: null, radiusMeters: null };

export const usesLocation = (rule: JoinRule): boolean => rule === "nearby" || rule === "nearby_or_code";
export const usesCode = (rule: JoinRule): boolean => rule === "code" || rule === "nearby_or_code";

export function parsePublicJoinPolicy(data: unknown): PublicJoinPolicy {
  if (!data || typeof data !== "object") return FAIL_CLOSED_POLICY;
  const d = data as Record<string, unknown>;
  const rule = RULES.find((r) => r === d.rule);
  if (!rule) return FAIL_CLOSED_POLICY;
  if (!usesLocation(rule)) return { rule, venueName: null, radiusMeters: null };
  if (typeof d.venueName !== "string" || !d.venueName || typeof d.radiusMeters !== "number") return FAIL_CLOSED_POLICY;
  return { rule, venueName: d.venueName, radiusMeters: d.radiusMeters };
}

/** Never rejects: any failure is the fail-closed policy. */
export async function fetchJoinPolicy(): Promise<PublicJoinPolicy> {
  try {
    const res = await fetch("/api/join/policy", { credentials: "include" });
    if (!res.ok) return FAIL_CLOSED_POLICY;
    return parsePublicJoinPolicy(await res.json());
  } catch {
    return FAIL_CLOSED_POLICY;
  }
}

export function hasJoinPass(pass: JoinPass | null | undefined): boolean {
  if (!pass) return false;
  if (pass.inviteCode) return true;
  return typeof pass.joinLatitude === "number" && typeof pass.joinLongitude === "number";
}

export function formatRadius(meters: number): string {
  return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

const venueOf = (policy: PublicJoinPolicy) => policy.venueName ?? "the venue";
const radiusOf = (policy: PublicJoinPolicy) => formatRadius(policy.radiusMeters ?? 0);

export function joinIntro(policy: PublicJoinPolicy): string {
  if (!usesLocation(policy.rule)) {
    return "CoffeeShop is invite-only during the beta. Enter the code you were given to continue.";
  }
  const base = `This server is for people at ${venueOf(policy)}. If you are there now, you can join straight away.`;
  return usesCode(policy.rule) ? `${base} Otherwise you need an invitation code.` : base;
}

export function nearbyHelp(policy: PublicJoinPolicy): string {
  return `We check once that you are within ${radiusOf(policy)} of ${venueOf(policy)}. Your browser will ask for permission. Your exact position is not kept.`;
}

export function tooFarMessage(policy: PublicJoinPolicy): string {
  const how = usesCode(policy.rule) ? "to join without a code" : "to join";
  return `You need to be within ${radiusOf(policy)} of ${venueOf(policy)} ${how}. Try again when you are there.`;
}

export type JoinLocationProblem = "denied" | "unavailable" | "rate_limited" | "network";

export class JoinLocationError extends Error {
  constructor(public problem: JoinLocationProblem) {
    super(problem);
    this.name = "JoinLocationError";
  }
}

export function locationProblemMessage(problem: JoinLocationProblem, policy: PublicJoinPolicy): string {
  switch (problem) {
    case "denied":
      return usesCode(policy.rule)
        ? "We need your location once to check you're nearby. Allow it in your browser, or enter a code."
        : "We need your location once to check you're nearby. Allow it in your browser and try again.";
    case "unavailable":
      return "Couldn't get your location. Step outside or try again.";
    case "rate_limited":
      return "Too many attempts. Wait a minute and try again.";
    case "network":
      return "Couldn't check your location. Please try again.";
  }
}

/** One fresh, high-accuracy fix. Rejects with JoinLocationError. */
export function getBrowserPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new JoinLocationError("unavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) => reject(new JoinLocationError(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** UX pre-check; sign-up re-checks on the server. Rejects with JoinLocationError. */
export async function checkNearby(latitude: number, longitude: number): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch("/api/join/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ latitude, longitude }),
    });
  } catch {
    throw new JoinLocationError("network");
  }
  if (res.status === 429) throw new JoinLocationError("rate_limited");
  if (!res.ok) throw new JoinLocationError("network");
  const data = await res.json().catch(() => null);
  return data?.nearby === true;
}

/** apiRequest reports failures as "<status>: <message>". True for the three joining refusals. */
export function isJoinRefused(errorMessage: string | undefined): boolean {
  if (!errorMessage || !errorMessage.startsWith("403")) return false;
  const m = errorMessage.toLowerCase();
  return m.includes("invite code") || m.includes("near the venue");
}

// ── Admin form ───────────────────────────────────────────────────────────────
const RADIUS_MIN_M = 200;
const RADIUS_MAX_M = 100000;

/** Form state is strings so half-typed numbers are allowed while editing. */
export type JoinPolicyForm = { rule: JoinRule; venueName: string; latitude: string; longitude: string; radiusMeters: string };

export const toJoinPolicyForm = (p: JoinPolicy): JoinPolicyForm => ({
  rule: p.rule,
  venueName: p.venueName ?? "",
  latitude: p.latitude === null ? "" : String(p.latitude),
  longitude: p.longitude === null ? "" : String(p.longitude),
  radiusMeters: p.radiusMeters === null ? "" : String(p.radiusMeters),
});

export const parseNumber = (s: string): number | null => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

/** The request body for PUT /api/admin/join-policy, or a message naming what is missing. */
export function buildPolicy(form: JoinPolicyForm): { ok: true; policy: JoinPolicy } | { ok: false; message: string } {
  const policy: JoinPolicy = {
    rule: form.rule,
    venueName: form.venueName.trim() || null,
    latitude: parseNumber(form.latitude),
    longitude: parseNumber(form.longitude),
    radiusMeters: parseNumber(form.radiusMeters),
  };
  if (!usesLocation(form.rule)) {
    // The venue group is hidden for these rules, but the server range-checks the
    // fields under every rule: keep each only if valid on its own, else null.
    const { venueName, latitude, longitude, radiusMeters } = policy;
    return {
      ok: true,
      policy: {
        rule: policy.rule,
        venueName: venueName !== null && venueName.length <= 60 ? venueName : null,
        latitude: latitude !== null && latitude >= -90 && latitude <= 90 ? latitude : null,
        longitude: longitude !== null && longitude >= -180 && longitude <= 180 ? longitude : null,
        radiusMeters:
          radiusMeters !== null && Number.isInteger(radiusMeters) && radiusMeters >= RADIUS_MIN_M && radiusMeters <= RADIUS_MAX_M
            ? radiusMeters
            : null,
      },
    };
  }
  if (!policy.venueName) return { ok: false, message: "Enter the name newcomers will see." };
  if (policy.venueName.length > 60) return { ok: false, message: "The name can be at most 60 characters." };
  if (policy.latitude === null || policy.latitude < -90 || policy.latitude > 90) {
    return { ok: false, message: "Enter a latitude between -90 and 90." };
  }
  if (policy.longitude === null || policy.longitude < -180 || policy.longitude > 180) {
    return { ok: false, message: "Enter a longitude between -180 and 180." };
  }
  if (
    policy.radiusMeters === null || !Number.isInteger(policy.radiusMeters) ||
    policy.radiusMeters < RADIUS_MIN_M || policy.radiusMeters > RADIUS_MAX_M
  ) {
    return { ok: false, message: "Enter a whole number of metres between 200 and 100000." };
  }
  return { ok: true, policy };
}

/** Turns an apiRequest failure ("<status>: <message>") into what the admin should read. */
export function describeSaveError(errorMessage: string | undefined): string {
  const m = errorMessage ?? "";
  if (m.startsWith("400")) {
    const detail = m.slice(3).replace(/^:\s*/, "").trim();
    return detail
      ? `The server did not accept this rule: ${detail}`
      : "The server did not accept this rule. Check the venue fields and try again.";
  }
  // apiRequest rewrites a 401 to "Session expired…" and a CSRF 403 to "…session may have expired…".
  if (m.startsWith("401") || m.startsWith("403") || /session (may have )?expired/i.test(m)) {
    return "Your admin session has expired. Reload the page, sign in again and retry.";
  }
  if (m.startsWith("429")) return "Too many changes in a short time. Wait a minute and try again.";
  return "Could not save the joining rule. Check your connection and try again.";
}
