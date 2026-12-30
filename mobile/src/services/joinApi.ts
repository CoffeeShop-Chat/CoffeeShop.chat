import {apiClient} from './apiClient';
import type {PublicJoinPolicy} from '@shared/schema';
import {readPublicJoinPolicy} from '../utils/joinPolicy';

/** Thrown when POST /api/join/check is rate-limited (10/minute/IP). */
export class JoinCheckRateLimitError extends Error {
  constructor() {
    super('Too many attempts. Wait a minute and try again.');
    this.name = 'JoinCheckRateLimitError';
  }
}

/** How long one read may take, and the waits before the second and third try. */
const POLICY_TIMEOUT_MS = 6000;
const POLICY_RETRY_WAITS_MS = [1000, 2000];
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function readOnce(): Promise<PublicJoinPolicy | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POLICY_TIMEOUT_MS);
  try {
    return readPublicJoinPolicy(await apiClient.get<unknown>('/api/join/policy', undefined, controller.signal));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The server's joining rule, or null when it could not be read (no connection,
 * no answer in time, an error status, a body that is not a rule). Three tries.
 * Never a made-up rule: a guessed "code" showed the invitation screen on an
 * open server. The server alone decides at account creation.
 */
async function policy(): Promise<PublicJoinPolicy | null> {
  for (let attempt = 0; ; attempt++) {
    const found = await readOnce();
    if (found) {
      return found;
    }
    if (attempt >= POLICY_RETRY_WAITS_MS.length) {
      return null;
    }
    await sleep(POLICY_RETRY_WAITS_MS[attempt]);
  }
}

let policyPromise: Promise<PublicJoinPolicy | null> | null = null;

/**
 * One fetch per app run, shared by the welcome screen and InviteScreen. Only a
 * SUCCESSFUL load is kept: a failed one resolves null and the next call reads
 * again, so one bad moment at launch cannot pin the app to "couldn't reach".
 */
async function policyCached(): Promise<PublicJoinPolicy | null> {
  if (!policyPromise) {
    const shared = policy().then(found => {
      if (!found && policyPromise === shared) {
        policyPromise = null;
      }
      return found;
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
