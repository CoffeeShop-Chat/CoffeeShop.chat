import {apiClient} from './apiClient';

/** Thrown when POST /api/invite/request is rate-limited (3/hour/IP). */
export class InviteRequestRateLimitError extends Error {
  constructor() {
    super('Too many requests from your connection. Please try again later.');
    this.name = 'InviteRequestRateLimitError';
  }
}

/**
 * Whether the closed-beta invite gate is on. FAIL-CLOSED: any error (network,
 * malformed body) reports the gate as required — the invite screen must never
 * silently open because the flag was unreadable.
 */
async function required(): Promise<boolean> {
  try {
    const res = await apiClient.get<{required?: boolean}>('/api/invite/required');
    return res?.required !== false;
  } catch {
    return true;
  }
}

let requiredPromise: Promise<boolean> | null = null;

/**
 * Cached variant of required(): one fetch per app run, shared by the welcome
 * screen's INVITE ONLY signal and InviteScreen's gate check. Same fail-closed
 * semantics; the enforcement point (account creation) re-checks server-side.
 */
async function requiredCached(): Promise<boolean> {
  if (!requiredPromise) {
    requiredPromise = required();
  }
  return requiredPromise;
}

/** Drop the cached answer (tests; and a switch to a different server). */
function clearRequiredCache(): void {
  requiredPromise = null;
}

/**
 * Read-only validity check (no consume). Only a definitive server answer
 * resolves `false` for an invalid code — any thrown error (network, 5xx,
 * 429) PROPAGATES so the caller can distinguish "code is wrong" from
 * "couldn't reach the server" and show different copy.
 */
async function validate(code: string): Promise<boolean> {
  const res = await apiClient.post<{valid?: boolean}>('/api/invite/validate', {code});
  return res?.valid === true;
}

/**
 * Self-serve invitation request. The server always answers a generic 200
 * (anti-enumeration) — resolving means "submitted", nothing more. 429 is
 * surfaced as InviteRequestRateLimitError so the screen can show its own copy.
 */
async function request(data: {email: string; message?: string; ageAttested: true}): Promise<void> {
  try {
    await apiClient.post('/api/invite/request', {
      email: data.email,
      message: data.message,
      ageAttested: data.ageAttested,
    });
  } catch (error: any) {
    if (String(error?.message ?? '').startsWith('429')) {
      throw new InviteRequestRateLimitError();
    }
    throw error;
  }
}

export const inviteApi = {required, requiredCached, clearRequiredCache, validate, request};
