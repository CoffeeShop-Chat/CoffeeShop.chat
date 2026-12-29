// Joining rule — pure helpers (no native or network imports, so screens can use
// them under Jest). Types only from @shared/schema: at runtime @shared maps to
// mobile/src/types, so the rule list is repeated here.
import type {JoinRule, PublicJoinPolicy} from '@shared/schema';

const RULES: readonly JoinRule[] = ['open', 'code', 'nearby', 'nearby_or_code'];

export const usesLocation = (rule: JoinRule): boolean => rule === 'nearby' || rule === 'nearby_or_code';
export const usesCode = (rule: JoinRule): boolean => rule === 'code' || rule === 'nearby_or_code';

/** A usable rule from a server's reply, or null when the reply is not one. */
export function readPublicJoinPolicy(data: unknown): PublicJoinPolicy | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const d = data as Record<string, unknown>;
  const rule = RULES.find(r => r === d.rule);
  if (!rule) {
    return null;
  }
  if (!usesLocation(rule)) {
    return {rule, venueName: null, radiusMeters: null};
  }
  if (typeof d.venueName !== 'string' || !d.venueName || typeof d.radiusMeters !== 'number') {
    return null;
  }
  return {rule, venueName: d.venueName, radiusMeters: d.radiusMeters};
}

/**
 * Only for DESCRIBING a server (the Confirm screen reads `join` from
 * /api/server-info): a description that makes no sense is shown as "code".
 * The live rule that decides which sign-up screen appears is read with
 * readPublicJoinPolicy and is never guessed (services/joinApi.ts).
 */
export const FAIL_CLOSED_POLICY: PublicJoinPolicy = {rule: 'code', venueName: null, radiusMeters: null};

export function parsePublicJoinPolicy(data: unknown): PublicJoinPolicy {
  return readPublicJoinPolicy(data) ?? FAIL_CLOSED_POLICY;
}

/** Shown when the live rule could not be read. */
export const JOIN_UNAVAILABLE_MESSAGE = "We couldn't reach the server. Check your connection and try again.";

export function formatRadius(meters: number): string {
  return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

const venueOf = (policy: PublicJoinPolicy) => policy.venueName ?? 'the venue';
const radiusOf = (policy: PublicJoinPolicy) => formatRadius(policy.radiusMeters ?? 0);

export function joinTitle(policy: PublicJoinPolicy): string {
  return usesLocation(policy.rule) ? `Join ${venueOf(policy)}` : "You're invited";
}

export function joinIntro(policy: PublicJoinPolicy): string {
  if (!usesLocation(policy.rule)) {
    return 'CoffeeShop is invite-only during the beta. Enter the code you were given to continue.';
  }
  const base = `This server is for people at ${venueOf(policy)}. If you are there now, you can join straight away.`;
  return usesCode(policy.rule) ? `${base} Otherwise you need an invitation code.` : base;
}

export function nearbyHelp(policy: PublicJoinPolicy): string {
  return `We check once that you are within ${radiusOf(policy)} of ${venueOf(policy)}. Your exact position is not kept.`;
}

export function tooFarMessage(policy: PublicJoinPolicy): string {
  const how = usesCode(policy.rule) ? 'to join without a code' : 'to join';
  return `You need to be within ${radiusOf(policy)} of ${venueOf(policy)} ${how}. Try again when you are there.`;
}

/** One sentence saying who may join; shown before someone switches to a server. */
export function joinRuleSummary(policy: PublicJoinPolicy): string {
  switch (policy.rule) {
    case 'open':
      return 'Open to anyone';
    case 'code':
      return 'Invitation code needed';
    case 'nearby':
      return `Be near ${venueOf(policy)}`;
    case 'nearby_or_code':
      return `Be near ${venueOf(policy)}, or have a code`;
  }
}

/** One line under the welcome screen's sign-up button; null when sign-up is open. */
export function welcomeNote(policy: PublicJoinPolicy): string | null {
  switch (policy.rule) {
    case 'open':
      return null;
    case 'code':
      return "The beta is invitation-only — you'll enter your code next, or you can request one.";
    case 'nearby':
      return `Join when you are at ${venueOf(policy)}.`;
    case 'nearby_or_code':
      return `Join when you are at ${venueOf(policy)}, or with a code.`;
  }
}

export type JoinLocationProblem = 'simulated' | 'denied' | 'imprecise' | 'unavailable' | 'rate_limited' | 'network';

export function locationProblemMessage(problem: JoinLocationProblem, policy: PublicJoinPolicy): string {
  switch (problem) {
    case 'denied':
      return usesCode(policy.rule)
        ? "The app needs your location once to check you're nearby. Allow it in Settings, or enter a code."
        : "The app needs your location once to check you're nearby. Allow it in Settings and try again.";
    case 'simulated':
      return usesCode(policy.rule)
        ? 'Your device marked this reading as simulated. Try a fresh location or enter a code.'
        : 'Your device marked this reading as simulated. Try a fresh location to confirm you are nearby.';
    case 'imprecise':
      return usesCode(policy.rule)
        ? 'This check needs your precise location. Tap Check again and allow precise location, or enter a code.'
        : 'This check needs your precise location. Tap Check again and allow precise location.';
    case 'unavailable':
      return "Couldn't get your location. Step outside or try again.";
    case 'rate_limited':
      return 'Too many attempts. Wait a minute and try again.';
    case 'network':
      return "Couldn't check your location. Please try again.";
  }
}

/** apiClient reports failures as "<status>: <message>". True for the three joining refusals. */
export function isJoinRefused(errorMessage: string | undefined): boolean {
  if (!errorMessage || !errorMessage.startsWith('403')) {
    return false;
  }
  const m = errorMessage.toLowerCase();
  return m.includes('invite code') || m.includes('near the venue');
}

/** Title and body for the alert shown when the server refuses the sign-up (403). */
export function joinRefusalAlert(errorMessage: string | undefined): {title: string; body: string} {
  const m = (errorMessage ?? '').toLowerCase();
  if (m.includes('near the venue or')) {
    return {
      title: "Couldn't confirm you can join",
      body: "We couldn't confirm you are near the venue, or that your invite code is still valid. Please try again.",
    };
  }
  if (m.includes('near the venue')) {
    return {
      title: "Couldn't confirm you can join",
      body: "We couldn't confirm you are near the venue. Please check your location again.",
    };
  }
  return {
    title: 'Invite code no longer valid',
    body: 'That invite code has already been used or revoked. Please enter a different code.',
  };
}
