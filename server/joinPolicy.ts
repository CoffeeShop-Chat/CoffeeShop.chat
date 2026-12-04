import { eq } from "drizzle-orm";
import { db } from "./db";
import { isInviteGateEnabled } from "./inviteCodes";
import {
  serverSettings,
  joinPolicySchema,
  ruleUsesLocation,
  type JoinPolicy,
  type JoinVia,
  type PublicJoinPolicy,
} from "../shared/schema";

const JOIN_POLICY_KEY = "join_policy";
const EARTH_RADIUS_M = 6_371_000;

type Point = { latitude: number; longitude: number };

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (haversine). Pure; no PostGIS on purpose. */
export function distanceMeters(a: Point, b: Point): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const validCoord = (v: unknown, limit: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= limit;

/** True only when the rule involves location AND the offered point is inside the venue radius. */
export function isNearby(policy: JoinPolicy, lat: unknown, lng: unknown): boolean {
  if (!ruleUsesLocation(policy.rule)) return false;
  if (policy.latitude === null || policy.longitude === null || policy.radiusMeters === null) return false;
  if (!validCoord(lat, 90) || !validCoord(lng, 180)) return false;
  const d = distanceMeters({ latitude: policy.latitude, longitude: policy.longitude }, { latitude: lat, longitude: lng });
  return d <= policy.radiusMeters;
}

export type JoinDenial = "JOIN_CODE_REQUIRED" | "JOIN_NOT_NEARBY" | "JOIN_NEARBY_OR_CODE_REQUIRED";
export type JoinDecision = { allowed: true; via: JoinVia } | { allowed: false; reason: JoinDenial };

export const JOIN_DENIAL_MESSAGES: Record<JoinDenial, string> = {
  JOIN_CODE_REQUIRED: "A valid invite code is required.",
  JOIN_NOT_NEARBY: "You need to be near the venue to join this server.",
  JOIN_NEARBY_OR_CODE_REQUIRED: "You need to be near the venue or have a valid invite code to join this server.",
};

/** The whole joining-rule table in one pure function. */
export function evaluateJoin(
  policy: JoinPolicy,
  input: { inviteCodeValid: boolean; joinLat: unknown; joinLng: unknown },
): JoinDecision {
  switch (policy.rule) {
    case "open":
      return { allowed: true, via: "open" };
    case "code":
      return input.inviteCodeValid ? { allowed: true, via: "code" } : { allowed: false, reason: "JOIN_CODE_REQUIRED" };
    case "nearby":
      return isNearby(policy, input.joinLat, input.joinLng)
        ? { allowed: true, via: "nearby" }
        : { allowed: false, reason: "JOIN_NOT_NEARBY" };
    case "nearby_or_code":
      if (input.inviteCodeValid) return { allowed: true, via: "code" };
      return isNearby(policy, input.joinLat, input.joinLng)
        ? { allowed: true, via: "nearby" }
        : { allowed: false, reason: "JOIN_NEARBY_OR_CODE_REQUIRED" };
  }
}

/** The rule a server has before an admin ever saves one: today's INVITE_GATE_ENABLED behaviour. */
export function policyFromEnv(): JoinPolicy {
  return {
    rule: isInviteGateEnabled() ? "code" : "open",
    venueName: null,
    latitude: null,
    longitude: null,
    radiusMeters: null,
  };
}

/** What an unreadable stored rule means: nobody gets in without a code. */
export const FAIL_CLOSED_POLICY: JoinPolicy = {
  rule: "code",
  venueName: null,
  latitude: null,
  longitude: null,
  radiusMeters: null,
};

/** Stored rule; the env-derived one when no row exists; fail-closed when a row exists but is invalid. */
export async function getJoinPolicy(): Promise<JoinPolicy> {
  const [row] = await db
    .select({ value: serverSettings.value })
    .from(serverSettings)
    .where(eq(serverSettings.key, JOIN_POLICY_KEY))
    .limit(1);
  if (!row) return policyFromEnv();
  const parsed = joinPolicySchema.safeParse(row.value);
  if (!parsed.success) {
    console.error("Stored join policy is invalid; requiring an invite code until an admin saves the rule again");
    return FAIL_CLOSED_POLICY;
  }
  return parsed.data;
}

/** Validate and store. Throws ZodError on invalid input. */
export async function setJoinPolicy(input: unknown, adminUserId: string | null): Promise<JoinPolicy> {
  const policy = joinPolicySchema.parse(input);
  const now = new Date();
  await db
    .insert(serverSettings)
    .values({ key: JOIN_POLICY_KEY, value: policy, updatedAt: now, updatedBy: adminUserId })
    .onConflictDoUpdate({
      target: serverSettings.key,
      set: { value: policy, updatedAt: now, updatedBy: adminUserId },
    });
  return policy;
}

export function toPublicJoinPolicy(policy: JoinPolicy): PublicJoinPolicy {
  // The admin form keeps the venue fields across a switch to code/open; do not publish them.
  if (!ruleUsesLocation(policy.rule)) return { rule: policy.rule, venueName: null, radiusMeters: null };
  return { rule: policy.rule, venueName: policy.venueName, radiusMeters: policy.radiusMeters };
}
