import {apiClient} from './apiClient';
import type {PublicJoinPolicy} from '@shared/schema';
import {FAIL_CLOSED_POLICY, parsePublicJoinPolicy} from '../utils/joinPolicy';

/** Thrown when POST /api/join/check is rate-limited (10/minute/IP). */
export class JoinCheckRateLimitError extends Error {
  constructor() {
    super('Too many attempts. Wait a minute and try again.');
    this.name = 'JoinCheckRateLimitError';
  }
}

/**
 * The server's joining rule. FAIL-CLOSED: any error (network, malformed body)
 * reports "code required" — sign-up must never silently open because the rule
 * was unreadable. Enforcement is server-side at account creation regardless.
 */
async function loadPolicy(): Promise<{policy: PublicJoinPolicy; ok: boolean}> {
  try {
    const parsed = parsePublicJoinPolicy(await apiClient.get<unknown>('/api/join/policy'));
    // parsePublicJoinPolicy returns the shared fallback object for anything unusable.
    return {policy: parsed, ok: parsed !== FAIL_CLOSED_POLICY};
  } catch {
    return {policy: FAIL_CLOSED_POLICY, ok: false};
  }
}

async function policy(): Promise<PublicJoinPolicy> {
  return (await loadPolicy()).policy;
}

let policyPromise: Promise<PublicJoinPolicy> | null = null;

/**
 * One fetch per app run, shared by the welcome screen and InviteScreen. Only a
 * SUCCESSFUL load is kept: a failed one resolves fail-closed but the next call
 * fetches again, so one bad request at launch cannot pin the app to "code".
 */
async function policyCached(): Promise<PublicJoinPolicy> {
  if (!policyPromise) {
    const shared = loadPolicy().then(r => {
      if (!r.ok && policyPromise === shared) {
        policyPromise = null;
      }
      return r.policy;
    });
    policyPromise = shared;
  }
  return policyPromise;
}

/** Drop the cached rule (tests; a refused sign-up; and ServerProvider on a switch of server). */
function clearPolicyCache(): void {
  policyPromise = null;
}

/**
 * UX pre-check: is this position inside the venue radius? The server answers
 * yes/no only. Sign-up re-checks. 429 → JoinCheckRateLimitError; other errors propagate.
 */
async function checkNearby(latitude: number, longitude: number): Promise<boolean> {
  try {
    const res = await apiClient.post<{nearby?: boolean}>('/api/join/check', {latitude, longitude});
    return res?.nearby === true;
  } catch (error: any) {
    if (String(error?.message ?? '').startsWith('429')) {
      throw new JoinCheckRateLimitError();
    }
    throw error;
  }
}

export const joinApi = {policy, policyCached, clearPolicyCache, checkNearby};
